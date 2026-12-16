import { useMemo, useState, useEffect, useCallback, useRef } from 'react'
import { motion } from 'framer-motion'
import { CheckCircle, XCircle, Camera, ChevronLeft, ChevronRight, Edit3, Image as ImageIcon, Lock } from 'lucide-react'
import toast from 'react-hot-toast'
import { auditService, staffService, categoryService, subcategoryService, taskService, shopService, reportService } from '../services/apiService'
import CustomDataTable from '../components/DataTable'
import { useI18n } from '../i18n.jsx'
import { getImageUrl } from '../services/api'
import ModalPortal from '../components/ModalPortal'

/** Categories API often omits shop_ids; empty list = applies to any shop selected for auditing. */
function categoryAppliesToSelectedShop(cat, shopIdNum) {
  if (!cat || !Number.isFinite(Number(shopIdNum)) || Number(shopIdNum) <= 0) return false
  const raw = cat.shop_ids ?? cat.shopIds
  const ids = Array.isArray(raw) ? raw.map((x) => Number(x)).filter((n) => Number.isFinite(n) && n > 0) : []
  if (ids.length === 0) return true
  return ids.includes(Number(shopIdNum))
}

function categoryHasRateAllEmployees(cat) {
  if (!cat) return false
  const v = cat.rate_all_employees ?? cat.rateAllEmployees
  return v === 1 || v === true || v === '1' || String(v).toLowerCase() === 'true'
}

const AuditingSystem = () => {
  const { t } = useI18n()
  const [audits, setAudits] = useState([])
  const [staff, setStaff] = useState([])
  const [shops, setShops] = useState([])
  const [categories, setCategories] = useState([])
  const [subcategories, setSubcategories] = useState([])
  const [tasks, setTasks] = useState([])
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [loading, setLoading] = useState(true)
  const [actionHiddenIds, setActionHiddenIds] = useState(() => new Set())
  /** Keys: `audit-{id}` | `task-{taskId}` while upload in progress */
  const [photoUploading, setPhotoUploading] = useState(() => new Set())
  /** Rate-all mode: task_id -> saved audit_photo path (server may not be refetched) */
  const [rateAllTaskPhotos, setRateAllTaskPhotos] = useState({})
  const [togglingAuditDay, setTogglingAuditDay] = useState(false)
  // DataTable state (client-side)
  const [tableSearch, setTableSearch] = useState('')
  const [filters, setFilters] = useState({
    status: 'all',
    categoryId: '',
    subcategoryId: '',
    taskId: '',
    staffId: '',
    level: '',
    date: ''
  })
  const [auditConfig, setAuditConfig] = useState({
    date: '',
    shopId: '',
    selectedStaffId: ''
  })
  const isAllShops = auditConfig.shopId === 'all'
  const [filteredStaff, setFilteredStaff] = useState([])
  const [formData, setFormData] = useState({
    date: '',
    level: '',
    staffId: '', // Single staff selection
    categoryId: '',
    subcategoryId: '',
    taskId: '',
    status: 'pending'
  })
  /** Index into tableData — opened task detail panel for updates */
  const [taskWorkIndex, setTaskWorkIndex] = useState(null)
  /** Local drafts for audit/task comments while the update panel is open */
  const [taskCommentDrafts, setTaskCommentDrafts] = useState({})

  useEffect(() => {
    fetchData()
  }, [])

  useEffect(() => {
    if (!auditConfig.date || !auditConfig.shopId) {
      setFilteredStaff([])
      return
    }
    if (isAllShops) {
      setFilteredStaff(staff)
      return
    }
    const shopIdNum = Number(auditConfig.shopId)
    const inShop = staff.filter((s) => (s.shop_ids || []).some((sid) => Number(sid) === shopIdNum))
    setFilteredStaff(inShop)
  }, [auditConfig.date, auditConfig.shopId, staff])

  const isRateAllMode = useMemo(() => {
    if (!filters.categoryId) return false
    const cat = categories.find(c => Number(c.id) === Number(filters.categoryId))
    if (!cat || !categoryHasRateAllEmployees(cat)) return false
    if (isAllShops) return true
    if (!auditConfig.shopId) return false
    const shopIdNum = Number(auditConfig.shopId)
    return categoryAppliesToSelectedShop(cat, shopIdNum)
  }, [auditConfig.shopId, filters.categoryId, categories, isAllShops])

  /** Single-staff view: category has "rate all" + linked to shop → complete-for-shop applies to all staff */
  const getRateAllShopCompleteMeta = useCallback(
    (row) => {
      if (!row || !auditConfig.shopId || isRateAllMode) return null
      const catId = Number(row.category_id ?? row.categoryId ?? filters.categoryId)
      if (!Number.isFinite(catId) || catId <= 0) return null
      const cat = categories.find((c) => Number(c.id) === catId)
      if (!cat || !categoryHasRateAllEmployees(cat)) return null
      if (!isAllShops) {
        const shopIdNum = Number(auditConfig.shopId)
        if (!categoryAppliesToSelectedShop(cat, shopIdNum)) return null
      }
      const taskId = Number(row.task_id ?? row.taskId)
      if (!Number.isFinite(taskId) || taskId <= 0) return null
      return { categoryId: catId, taskId }
    },
    [categories, auditConfig.shopId, filters.categoryId, isAllShops, isRateAllMode]
  )

  const getTaskCommentKey = useCallback(
    (row) => {
      if (!row) return 'row-'
      if (isRateAllMode) return `task-${row.id}`
      const meta = getRateAllShopCompleteMeta(row)
      if (meta) return `task-${meta.taskId}`
      const tid = row.task_id ?? row.taskId
      if (row.id != null && row.id !== '') return `audit-${row.id}`
      if (tid != null && tid !== '') return `task-${tid}`
      return 'row-unknown'
    },
    [isRateAllMode, getRateAllShopCompleteMeta]
  )

  const getTaskCommentValue = useCallback((row) => {
    if (!row) return ''
    const key = getTaskCommentKey(row)
    return (
      taskCommentDrafts[key] ??
      row.comment ??
      row.audit_comment ??
      row.remarks ??
      ''
    )
  }, [getTaskCommentKey, taskCommentDrafts])

  useEffect(() => {
    if (!auditConfig.date || !auditConfig.shopId) {
      setAudits([])
      return
    }
    // Rate-all mode: every eligible staff shares the same audit status per task, so
    // we still need to fetch audits (using a representative staff when no specific
    // staff is selected) — otherwise the table can never reflect a completed status.
    if (auditConfig.selectedStaffId || isRateAllMode) {
      fetchAudits()
    } else {
      setAudits([])
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [auditConfig.date, auditConfig.shopId, auditConfig.selectedStaffId, filters.status, filters.categoryId, filters.subcategoryId, filters.taskId, isRateAllMode])

  useEffect(() => {
    setRateAllTaskPhotos({})
  }, [auditConfig.date, auditConfig.shopId, filters.categoryId])

  const fetchData = async () => {
    try {
      setLoading(true)
      const [staffRes, shopsRes, categoriesRes, subcategoriesRes, tasksRes] = await Promise.all([
        staffService.getAll(undefined, { active_only: 1 }),
        shopService.getAll(),
        categoryService.getAll(),
        subcategoryService.getAll(),
        taskService.getAll()
      ])

      if (staffRes.data) setStaff(staffRes.data)
      if (shopsRes?.data) setShops(Array.isArray(shopsRes.data) ? shopsRes.data : [])
      if (categoriesRes.data) setCategories(categoriesRes.data)
      if (subcategoriesRes.data) setSubcategories(subcategoriesRes.data)
      if (tasksRes.data) setTasks(tasksRes.data)
    } catch (error) {
      console.error('Error fetching data:', error)
      toast.error(t('failed_to_fetch_data'))
    } finally {
      setLoading(false)
    }
  }

  const getSubcategoriesForFilter = () => {
    if (!filters.categoryId) return []
    return subcategories.filter(sub =>
      Number(sub.category_id || sub.categoryId) === Number(filters.categoryId)
    )
  }

  const fetchAudits = async (options = {}) => {
    const { silent = false, omitStatusFilter = false } =
      typeof options === 'boolean' ? { silent: options, omitStatusFilter: false } : options
    try {
      if (!auditConfig.date) {
        if (!silent) {
          console.log('fetchAudits: Missing required params', {
            date: auditConfig.date,
            selectedStaffId: auditConfig.selectedStaffId
          })
          setAudits([])
        }
        return
      }

      // Resolve which staff to query for. In rate-all mode the per-task audit status
      // is identical for every eligible staff member, so we can pick a representative
      // when no specific staff is selected and still display the correct status.
      let effectiveStaffId = auditConfig.selectedStaffId
      if (!effectiveStaffId && isRateAllMode) {
        const rep = filteredStaff[0] || staff[0]
        if (rep) effectiveStaffId = String(rep.id)
      }
      if (!effectiveStaffId) {
        if (!silent) {
          console.log('fetchAudits: No staff to query', {
            date: auditConfig.date,
            selectedStaffId: auditConfig.selectedStaffId,
            isRateAllMode
          })
          setAudits([])
        }
        return
      }

      // Extract month from date for auto-assignment (still uses month for grouping)
      const dateMonth = auditConfig.date.substring(0, 7) // YYYY-MM

      // Get the level from the (effective) staff member
      const selectedStaffMember = staff.find(s => s.id.toString() === String(effectiveStaffId))
      const staffLevel = selectedStaffMember ? (selectedStaffMember.current_level || selectedStaffMember.currentLevel) : ''

      const params = {
        date: auditConfig.date, // Required: date filter (YYYY-MM-DD)
        month: dateMonth, // Also pass month for auto-assignment logic
        level: staffLevel, // Use the (effective) staff member's own level
        staff_id: effectiveStaffId, // Required: staff filter
        auto_assign: 'true' // Auto-assign audits if they don't exist
      }
      if (auditConfig.shopId && !isAllShops) params.shop_id = auditConfig.shopId

      if (filters.status !== 'all' && !omitStatusFilter) params.status = filters.status
      if (filters.categoryId) params.category_id = filters.categoryId
      if (filters.subcategoryId) params.subcategory_id = filters.subcategoryId
      if (filters.taskId) params.task_id = filters.taskId

      if (!silent) {
        console.log('fetchAudits: Calling API with params (auto-assign enabled):', params)
        setLoading(true)
      }
      const response = await auditService.getAll(null, params)
      if (!silent) console.log('fetchAudits: API response:', response)
      if (response && response.data) {
        const rawAudits = response.data
        if (!silent) console.log('fetchAudits: Setting audits, count:', rawAudits.length)

        // Calculate count according to shop association (same logic as filteredAudits)
        let displayCount = rawAudits.length
        if (selectedStaffMember) {
          const hasShops = selectedStaffMember.shop_ids && selectedStaffMember.shop_ids.length > 0
          if (hasShops) {
            displayCount = rawAudits.filter(a =>
              (selectedStaffMember.shop_ids || []).map(Number).includes(Number(a.category_id))
            ).length
          } else {
            const shopCategoryIds = new Set(categories.filter(c => c.is_shop).map(c => Number(c.id)))
            displayCount = rawAudits.filter(a => !shopCategoryIds.has(Number(a.category_id))).length
          }
        }

        if (!silent && rawAudits.length > 0) {
          console.log('🔍 Frontend - Received audits with audited_by info:')
          rawAudits.slice(0, 5).forEach((audit, idx) => {
            const auditObj = audit || {}
            console.log(`  ${idx + 1}. ID: ${auditObj.id}, audited_by_user_id: ${auditObj.audited_by_user_id}, audited_by_username: "${auditObj.audited_by_username || 'NULL'}"`)
          })
        }

        setAudits(rawAudits)
        if (!silent) {
          if (rawAudits.length === 0) {
            console.log('fetchAudits: No audits found even after auto-assignment attempt')
          } else {
            const initType =
              rawAudits[0]?.audit_session_init ||
              response.headers?.['x-audit-session-init']
            const copiedFrom =
              rawAudits[0]?.audit_session_copied_from ||
              response.headers?.['x-audit-session-copied-from']
            if (initType === 'added_to_period') {
              const dates = rawAudits[0]?.audit_session_dates || []
              toast.success(
                dates.length
                  ? `Added to open audit period (${dates.join(', ')})`
                  : 'Added to current open audit period'
              )
            } else if (initType === 'fresh') {
              toast.success('New audit period started')
            } else if (initType === 'closed_session') {
              toast('This date is in a closed audit period — read-only', { icon: '🔒' })
            } else {
              toast.success(`Loaded ${displayCount} audit assignment(s)`)
            }
          }
        }
      } else {
        if (!silent) console.log('fetchAudits: No data in response')
        setAudits([])
      }
    } catch (error) {
      console.error('Error fetching audits:', error)
      if (!silent) {
        toast.error('Failed to fetch audits')
        setAudits([])
      }
    } finally {
      if (!silent) setLoading(false)
    }
  }

  const getFilteredSubcategories = () => {
    if (!formData.categoryId) return []
    return subcategories.filter(sub =>
      sub.category_id === parseInt(formData.categoryId) ||
      sub.categoryId === parseInt(formData.categoryId)
    )
  }

  const getFilteredTasks = () => {
    if (!formData.subcategoryId) return []
    const base = tasks.filter(task =>
      (task.category_id || task.categoryId) === parseInt(formData.categoryId) &&
      (task.subcategory_id || task.subcategoryId) === parseInt(formData.subcategoryId)
    )

    // Filter by level from auditConfig or formData
    const level = formData.level || auditConfig.level
    if (level) {
      return base.filter(t => Number(t.level) === Number(level))
    }

    // If no level in config, check selected staff level
    if (formData.staffId) {
      const selectedStaff = staff.find(s => s.id.toString() === formData.staffId.toString())
      if (selectedStaff) {
        const staffLevel = Number(selectedStaff.current_level || selectedStaff.currentLevel)
        if (staffLevel) {
          return base.filter(t => Number(t.level) === Number(staffLevel))
        }
      }
    }
    return base
  }

  const handleSubmit = async (e) => {
    e.preventDefault()

    // Validate required fields
    const date = formData.date || auditConfig.date
    // Derive level from selected staff
    const selectedStaffForSubmit = staff.find(s => s.id.toString() === (formData.staffId || auditConfig.selectedStaffId).toString())
    const level = selectedStaffForSubmit ? (selectedStaffForSubmit.current_level || selectedStaffForSubmit.currentLevel || '') : ''

    if (!date) {
      toast.error('Please select a date for the audit')
      return
    }

    if (!formData.staffId) {
      toast.error(t('please_select_staff'))
      return
    }

    // Validate category/task selection if provided
    if (formData.categoryId && (!formData.subcategoryId || !formData.taskId)) {
      toast.error('Please complete category, subcategory, and task selection')
      return
    }

    try {
      const data = {
        staff_id: formData.staffId, // Single staff ID
        category_id: formData.categoryId ? parseInt(formData.categoryId) : null,
        subcategory_id: formData.subcategoryId ? parseInt(formData.subcategoryId) : null,
        task_id: formData.taskId ? parseInt(formData.taskId) : null,
        status: formData.status,
        date: date, // Include date in the request (YYYY-MM-DD)
        month: date.substring(0, 7) // Also include month for grouping
      }

      // Validate staff selection
      if (!formData.staffId) {
        toast.error(t('please_select_staff'))
        return
      }

      // If no category/task selected, we can't create audit
      if (!data.category_id || !data.subcategory_id || !data.task_id) {
        toast.error(t('please_select_category_subcategory_task'))
        return
      }

      await auditService.create(data)
      toast.success(t('audit_assignment_created'))
      await fetchAudits()
      setIsModalOpen(false)
      setFormData({
        date: '',
        level: '',
        staffId: '',
        categoryId: '',
        subcategoryId: '',
        taskId: '',
        status: 'pending'
      })
    } catch (error) {
      console.error('Error creating audit:', error)
      toast.error(error.response?.data?.error || 'Failed to create audit')
    }
  }

  const [taskActionHidden, setTaskActionHidden] = useState(() => new Set())

  /** Rate-all task grid (no audit id on row): resolve one audit id for this task/date to drive PUT /audits/:id (backend fans out to all staff). */
  const resolveAuditIdForRateAllTask = useCallback(
    async (taskId) => {
      const tid = Number(taskId)
      if (!Number.isFinite(tid) || tid <= 0) return null
      if (!auditConfig.date || !auditConfig.shopId || !filters.categoryId) return null
      const sidRaw =
        auditConfig.selectedStaffId ||
        filteredStaff[0]?.id ||
        staff.find((s) => {
          if (isAllShops) return true
          const shopNum = Number(auditConfig.shopId)
          return (s.shop_ids || []).map(Number).includes(shopNum)
        })?.id
      const sid = sidRaw != null ? Number(sidRaw) : NaN
      if (!Number.isFinite(sid) || sid <= 0) return null
      const dateMonth = auditConfig.date.substring(0, 7)
      const staffMember = staff.find((s) => String(s.id) === String(sid))
      const staffLevel = staffMember ? (staffMember.current_level || staffMember.currentLevel) : ''
      const params = {
        date: auditConfig.date,
        month: dateMonth,
        level: staffLevel,
        staff_id: sid,
        auto_assign: 'true',
        category_id: filters.categoryId,
        task_id: tid
      }
      if (auditConfig.shopId && !isAllShops) {
        params.shop_id = Number(auditConfig.shopId)
      }
      try {
        const response = await auditService.getAll(null, params)
        const raw = response?.data || []
        const row = raw.find((r) => Number(r.task_id ?? r.taskId) === tid)
        const aid = row?.id != null ? Number(row.id) : null
        return Number.isFinite(aid) && aid > 0 ? aid : null
      } catch {
        return null
      }
    },
    [
      auditConfig.date,
      auditConfig.shopId,
      auditConfig.selectedStaffId,
      filters.categoryId,
      filteredStaff,
      staff,
      isAllShops
    ]
  )

  const handleStatusChange = async (auditId, newStatus, comment = '') => {
    try {
      const sourceRow = audits.find((a) => Number(a.id) === Number(auditId))
      const shopWideTaskId = sourceRow ? Number(sourceRow.task_id ?? sourceRow.taskId) : NaN

      // Pass the current date as audit_date for tracking. A task carried over from an earlier
      // day of the still-open session keeps its own day (so reports don't count it twice).
      const auditDate =
        sourceRow?.carried_from_date || auditConfig.date || new Date().toISOString().split('T')[0]

      // Hide the action buttons while processing
      setActionHiddenIds(prev => new Set([...prev, Number(auditId)]))
      console.log('🔄 Updating audit:', { auditId, newStatus, auditDate })

      const normalizedComment = String(comment ?? '').trim()
      const updatePayload = {
        status: newStatus,
        audit_date: auditDate,
        comment: normalizedComment,
        audit_comment: normalizedComment,
        remarks: normalizedComment
      }
      if (auditConfig.shopId) {
        updatePayload.shop_id = isAllShops ? 'all' : Number(auditConfig.shopId)
      }
      const response = await auditService.update(auditId, updatePayload)

      const payload = response?.data || {}

      console.log('✅ Audit update response:', payload)

      // True whenever the backend expanded the update beyond the single anchor row.
      // Covers legacy `shop_wide_updated`, the renamed `all_staff_updated`, and the
      // explicit `scope` flag emitted by the rate-all path (shop-scoped or system-wide).
      const shopWide =
        (payload?.shop_wide_updated != null) ||
        (payload?.all_staff_updated != null) ||
        payload?.scope === 'shop' ||
        payload?.scope === 'all_shops' ||
        payload?.scope === 'shop_peers'

      const syncShopWideTaskRows = () => {
        if (!shopWide || !Number.isFinite(shopWideTaskId) || shopWideTaskId <= 0) return
        const completed = String(newStatus).toLowerCase() === 'completed'
        setAudits((prev) =>
          prev.map((a) => {
            if (Number(a.task_id ?? a.taskId) !== shopWideTaskId) return a
            const pts = Number(a.task_points ?? a.points ?? 0)
            return {
              ...a,
              status: completed ? 'completed' : 'pending',
              earned_points: completed ? pts : 0,
              audited_by_user_id: payload.audited_by_user_id ?? a.audited_by_user_id,
              audited_by_username: payload.audited_by_username ?? a.audited_by_username,
              last_audited_at: payload.last_audited_at ?? a.last_audited_at
            }
          })
        )
      }

      if (shopWide) {
        await fetchAudits({ silent: true, omitStatusFilter: true })
        syncShopWideTaskRows()
      } else {
        // Update local state immediately without refreshing from server
        setAudits((prev) =>
          prev.map((a) => {
            if (Number(a.id) !== Number(auditId)) return a
            const taskPoints = Number(a.task_points || 0)
            return {
              ...a,
              status: newStatus,
              comment: payload.comment ?? updatePayload.comment ?? a.comment,
              audit_comment: payload.audit_comment ?? updatePayload.audit_comment ?? a.audit_comment,
              remarks: payload.remarks ?? updatePayload.remarks ?? a.remarks,
              earned_points: newStatus === 'completed' ? taskPoints : 0,
              audit_photo: payload.audit_photo || a.audit_photo,
              audited_by_user_id: payload.audited_by_user_id || a.audited_by_user_id,
              audited_by_username: payload.audited_by_username || payload.username || a.audited_by_username,
              last_audited_at: payload.last_audited_at || a.last_audited_at
            }
          })
        )
      }

      // Remove from hidden set immediately
      setActionHiddenIds(prev => {
        const newSet = new Set(prev)
        newSet.delete(Number(auditId))
        return newSet
      })

      toast.success(t('audit_updated_successfully'))
      // Auditing on a closed day starts a new session: reload so the day shows as open again
      if (!isAuditDayOpen && !shopWide) {
        await fetchAudits({ silent: true })
      }
      if (payload?.cascadeUpdatedCount > 0) {
        toast.success(`Applied to ${payload.cascadeUpdatedCount} other staff — refreshing list`)
        await fetchAudits({ silent: true, omitStatusFilter: true })
      }
      if (payload?.awardedBonus?.name) {
        toast.success(t('bonus_earned').replace('{name}', payload.awardedBonus.name))
      }
      window.dispatchEvent(new Event('bonus-updated'))
      return true
    } catch (error) {
      console.error('Error updating audit:', error)
      // Remove from hidden set on error
      setActionHiddenIds(prev => {
        const newSet = new Set(prev)
        newSet.delete(Number(auditId))
        return newSet
      })
      toast.error(error?.response?.data?.error || t('failed_to_update_audit'))
      return false
    }
  }

  const photoUploadKey = (kind, id) => `${kind}-${id}`

  const saveAuditEvidencePhoto = async (auditId, file, canEdit) => {
    if (!canEdit || !file) return
    const key = photoUploadKey('audit', auditId)
    setPhotoUploading((prev) => new Set(prev).add(key))
    try {
      const fd = new FormData()
      fd.append('audit_photo', file)
      const res = await auditService.uploadPhoto(auditId, fd)
      const payload = res?.data || {}
      setAudits((prev) =>
        prev.map((a) =>
          Number(a.id) === Number(auditId)
            ? {
              ...a,
              audit_photo: payload.audit_photo || a.audit_photo,
              audited_by_user_id: payload.audited_by_user_id ?? a.audited_by_user_id,
              audited_by_username: payload.audited_by_username || a.audited_by_username,
              last_audited_at: payload.last_audited_at || a.last_audited_at
            }
            : a
        )
      )
      toast.success('Photo saved')
    } catch (e) {
      toast.error(e?.response?.data?.error || 'Failed to save photo')
    } finally {
      setPhotoUploading((prev) => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })
    }
  }

  const saveShopTaskEvidencePhoto = async (taskId, file, canEdit, categoryIdOverride) => {
    const catId =
      categoryIdOverride != null ? Number(categoryIdOverride) : Number(filters.categoryId)
    if (!canEdit || !file || !auditConfig.date || !auditConfig.shopId || isAllShops || !Number.isFinite(catId) || catId <= 0) {
      return
    }
    const key = photoUploadKey('task', taskId)
    setPhotoUploading((prev) => new Set(prev).add(key))
    try {
      const fd = new FormData()
      fd.append('audit_photo', file)
      fd.append('date', auditConfig.date)
      fd.append('shop_id', String(Number(auditConfig.shopId)))
      fd.append('category_id', String(catId))
      fd.append('task_id', String(Number(taskId)))
      const res = await auditService.uploadShopTaskPhoto(fd)
      const payload = res?.data || {}
      if (payload.audit_photo) {
        setRateAllTaskPhotos((prev) => ({ ...prev, [taskId]: payload.audit_photo }))
      }
      const n = payload.updated ?? 0
      toast.success(n > 0 ? 'Photo saved' : 'No team audits to attach photo to yet')
    } catch (e) {
      toast.error(e?.response?.data?.error || 'Failed to save photo')
    } finally {
      setPhotoUploading((prev) => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })
    }
  }

  // Removed toggleStaffSelection - now using single staff selection with radio buttons

  const filteredAudits = useMemo(() => {
    if (!auditConfig.selectedStaffId) return audits
    const selectedS = staff.find(s => s.id.toString() === auditConfig.selectedStaffId)
    if (!selectedS) return audits

    const staffShopIds = new Set((selectedS.shop_ids || []).map(Number))
    const shopCategoryIds = new Set(categories.filter(c => c.is_shop === 1 || c.is_shop === true).map(c => Number(c.id)))

    return audits.filter(a => {
      const catId = Number(a.category_id)
      if (shopCategoryIds.has(catId)) return false
      if (staffShopIds.size === 0) return true
      if (staffShopIds.has(catId)) return true
      const cat = categories.find(c => Number(c.id) === catId)
      const catShopIds = (cat?.shop_ids || []).map(Number)
      if (catShopIds.length === 0) return true
      return catShopIds.some(sid => staffShopIds.has(sid))
    })
  }, [audits, auditConfig.selectedStaffId, staff, categories])

  const filteredCategoriesForDropdown = useMemo(() => {
    const nonShops = categories.filter(c => !(c.is_shop === 1 || c.is_shop === true))
    if (!auditConfig.shopId || isAllShops) return nonShops
    const shopIdNum = Number(auditConfig.shopId)
    return nonShops.filter((c) => categoryAppliesToSelectedShop(c, shopIdNum))
  }, [categories, auditConfig.shopId, isAllShops])

  const displayStatus = useMemo(() => {
    return (raw) => {
      const s = String(raw || '').toLowerCase()
      if (s === 'completed') return 'completed'
      // Backend uses 'pending' for not completed; UI wants 'incomplete'
      if (s === 'pending') return 'incomplete'
      return s || 'incomplete'
    }
  }, [])

  const safeLower = (v) => String(v ?? '').toLowerCase()

  // When rate_all mode: category linked to shop with rate_all_employees
  const rateAllInfo = useMemo(() => {
    const catId = filters.categoryId
    const shopId = auditConfig.shopId
    if (!catId || !shopId) return null
    const cat = categories.find(c => Number(c.id) === Number(catId))
    if (!cat || !categoryHasRateAllEmployees(cat)) return null
    if (isAllShops) {
      return { shopNames: 'All shops' }
    }
    const shop = shops.find(s => Number(s.id) === Number(shopId))
    if (!shop || !categoryAppliesToSelectedShop(cat, Number(shopId))) return null
    return { shopNames: shop.name }
  }, [categories, shops, filters.categoryId, auditConfig.shopId, isAllShops])

  const rateAllTasks = useMemo(() => {
    if (!filters.categoryId) return []
    const catId = Number(filters.categoryId)
    // Match by id OR same category name (same as GET /audits): a branch category can share its
    // name with a global category whose tasks are also visible to the branch (e.g. "Boutique").
    const selectedCat = categories.find(c => Number(c.id) === catId)
    const catName = safeLower(selectedCat?.name).trim()
    let list = tasks.filter(t =>
      Number(t.category_id || t.categoryId) === catId ||
      (catName !== '' && safeLower(t.category_name).trim() === catName)
    )
    if (filters.subcategoryId) {
      list = list.filter(t => Number(t.subcategory_id || t.subcategoryId) === Number(filters.subcategoryId))
    }
    const q = safeLower(tableSearch).trim()
    if (q) {
      list = list.filter(t =>
        safeLower(t.task_details || '').includes(q) ||
        safeLower(t.category_name || '').includes(q) ||
        safeLower(t.subcategory_name || '').includes(q)
      )
    }
    // Rate-all rows come from the static `tasks` table and have no audit columns. Layer in
    // the latest audit row (status / audited_by / last_audited_at / audit_photo) from
    // `audits` state — keyed by task_id — so the table reflects the current DB state and
    // refreshes when `setAudits` runs after a PUT.
    const selectedDay = auditConfig.date ? String(auditConfig.date).slice(0, 10) : null
    const auditByTaskId = new Map()
    for (const a of audits) {
      const tid = Number(a.task_id ?? a.taskId)
      if (!Number.isFinite(tid) || tid <= 0) continue
      // A task completed earlier this month (carried_from_date) also shows on the selected day
      if (selectedDay && a.id && !a.carried_from_date) {
        const rowDay = String(a.audit_date ?? a.created_at ?? '').slice(0, 10)
        if (rowDay && rowDay !== selectedDay) continue
      }
      auditByTaskId.set(tid, a)
    }
    return list.map(task => {
      const tid = Number(task.id ?? task.task_id ?? task.taskId)
      const auditRow = auditByTaskId.get(tid)
      if (!auditRow) return task
      return {
        ...task,
        audit_id: auditRow.id,
        status: auditRow.status ?? task.status ?? 'pending',
        earned_points: auditRow.earned_points,
        audit_photo: auditRow.audit_photo ?? task.audit_photo,
        audited_by_user_id: auditRow.audited_by_user_id,
        audited_by_username: auditRow.audited_by_username,
        last_audited_at: auditRow.last_audited_at,
        audit_day_open: auditRow.audit_day_open,
        audit_session_status: auditRow.audit_session_status,
        audit_locked: auditRow.audit_locked,
        audit_touched: auditRow.audit_touched,
        raw_status: auditRow.raw_status,
        raw_last_audited_at: auditRow.raw_last_audited_at,
        raw_audited_by_user_id: auditRow.raw_audited_by_user_id
      }
    })
  }, [tasks, categories, audits, filters.categoryId, filters.subcategoryId, tableSearch, auditConfig.date])

  const rows = useMemo(() => {
    const q = safeLower(tableSearch).trim()
    let list = filteredAudits

    if (q) {
      list = list.filter(a => {
        return (
          safeLower(a.category_name).includes(q) ||
          safeLower(a.subcategory_name).includes(q) ||
          safeLower(a.task_details).includes(q) ||
          safeLower(displayStatus(a.status)).includes(q)
        )
      })
    }

    return list
  }, [filteredAudits, tableSearch, displayStatus])

  const tableData = useMemo(() => (isRateAllMode ? rateAllTasks : rows), [isRateAllMode, rateAllTasks, rows])

  const auditDayStaffId = useMemo(() => {
    if (auditConfig.selectedStaffId) return Number(auditConfig.selectedStaffId)
    if (isRateAllMode && filteredStaff[0]?.id) return Number(filteredStaff[0].id)
    return null
  }, [auditConfig.selectedStaffId, isRateAllMode, filteredStaff])

  const isAuditDayOpen = useMemo(() => {
    if (!audits.length) return true
    const row = audits.find((a) => a.audit_day_open !== undefined || a.audit_session_status)
    const r = row ?? audits[0]
    if (r?.audit_session_status === 'CLOSED') return false
    return r?.audit_day_open !== false
  }, [audits])

  const patchAuditDayOpen = async () => {
    if (!auditConfig.date || !Number.isFinite(auditDayStaffId) || auditDayStaffId <= 0) return
    if (!isAuditDayOpen) return
    if (togglingAuditDay) return
    setTogglingAuditDay(true)
    try {
      await reportService.patchAuditDayStatus({
        staff_id: auditDayStaffId,
        audit_date: auditConfig.date,
        action: 'close'
      })
      toast.success(
        t('audit_day_closed') ||
          'Audit period closed — all dates in this period are now read-only'
      )
      await fetchAudits({ silent: true })
    } catch (error) {
      console.error(error)
      toast.error(error?.response?.data?.error || 'Failed to close audit session')
    } finally {
      setTogglingAuditDay(false)
    }
  }

  const getRowEditContext = useCallback(
    (row) => {
      const rowMonth = isRateAllMode
        ? (auditConfig.date ? auditConfig.date.substring(0, 7) : null)
        : (row.created_at ? new Date(row.created_at).toISOString().substring(0, 7) : null)
      const auditDayClosed =
        row?.audit_session_status === 'CLOSED' || row?.audit_day_open === false
      // Only tasks audited in a closed session are locked; other tasks stay editable
      const canEdit = !row?.audit_locked
      return { rowMonth, canEdit, auditDayClosed }
    },
    [isRateAllMode, auditConfig.date]
  )

  useEffect(() => {
    const onKey = (e) => {
      if (e.key === 'Escape') setTaskWorkIndex(null)
    }
    if (taskWorkIndex != null) {
      window.addEventListener('keydown', onKey)
      return () => window.removeEventListener('keydown', onKey)
    }
  }, [taskWorkIndex])

  useEffect(() => {
    if (taskWorkIndex == null) return
    if (tableData.length === 0) {
      setTaskWorkIndex(null)
      return
    }
    if (taskWorkIndex >= tableData.length) {
      setTaskWorkIndex(tableData.length - 1)
    }
  }, [tableData.length, taskWorkIndex])

  const workRow = taskWorkIndex != null && tableData[taskWorkIndex] ? tableData[taskWorkIndex] : null

  // Table page (kept in sync with the table) so it can jump past the already audited tasks
  const [tablePage, setTablePage] = useState(1)
  const [tablePerPage, setTablePerPage] = useState(10)
  const lastAutoScrollKeyRef = useRef(null)
  const prevTaskWorkIndexRef = useRef(null)

  // Show the first task that is not audited yet: open its table page and scroll to it
  const scrollToFirstUnauditedTask = useCallback(() => {
    const isAudited = (r) =>
      safeLower(r.status) === 'completed' || r.last_audited_at != null || r.audited_by_user_id != null
    const idx = tableData.findIndex((r) => !isAudited(r))
    // Nothing audited yet (already at the top) or everything audited: stay where we are
    if (idx <= 0) return
    const page = tablePerPage > 0 ? Math.floor(idx / tablePerPage) + 1 : 1
    setTablePage(page)
    const key = isRateAllMode ? tableData[idx].id : tableData[idx].task_id
    setTimeout(() => {
      document.getElementById(`row-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    }, 150)
  }, [tableData, tablePerPage, isRateAllMode])

  // When a new task list is loaded (staff / date / category ...). The key holds the listed tasks,
  // so it only runs once the new list has arrived, not again when a task's status changes.
  useEffect(() => {
    if (loading || tableData.length === 0 || tableSearch.trim()) return
    const key = [
      auditConfig.date,
      auditConfig.selectedStaffId,
      isRateAllMode,
      tableData.map((r) => (isRateAllMode ? r.id : r.task_id)).join(',')
    ].join('|')
    if (lastAutoScrollKeyRef.current === key) return
    lastAutoScrollKeyRef.current = key
    setTablePage(1)
    scrollToFirstUnauditedTask()
  }, [loading, tableData, tableSearch, auditConfig.date, auditConfig.selectedStaffId, isRateAllMode, scrollToFirstUnauditedTask])

  // After closing the task panel (tasks were audited there)
  useEffect(() => {
    if (prevTaskWorkIndexRef.current != null && taskWorkIndex == null) scrollToFirstUnauditedTask()
    prevTaskWorkIndexRef.current = taskWorkIndex
  }, [taskWorkIndex, scrollToFirstUnauditedTask])

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-500">{t('loading')}</div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex items-center justify-between"
      >
        <div>
          <h1 className="text-3xl font-bold text-gray-800">Auditing System</h1>
          <p className="text-gray-600 mt-1">
            {auditConfig.date
              ? `Auditing for ${new Date(auditConfig.date).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}`
              : 'Assign and track audit tasks for staff'
            }
          </p>
        </div>
        {/* Assign Audit button hidden - not being used */}
      </motion.div>

      {/* Audit Configuration - Required Steps */}
      <div className="bg-gradient-to-r from-primary-50 to-blue-50 rounded-2xl shadow-lg p-6 border-2 border-primary-200">
        <h2 className="text-xl font-bold text-gray-800 mb-4">Audit Configuration (Required)</h2>
        <div className="mb-4">
          {/* Date and Shop - side by side */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                Select Date <span className="text-red-500">*</span>
              </label>
              <input
                type="date"
                value={auditConfig.date}
                onChange={(e) => {
                  const newDate = e.target.value
                  setAuditConfig({ ...auditConfig, date: newDate, shopId: '', selectedStaffId: '' })
                  setFilters({ ...filters, date: newDate })
                  setAudits([])
                }}
                required
                className="w-full px-4 py-3 border-2 border-primary-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white font-medium"
              />
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-2">
                Select Shop <span className="text-red-500">*</span>
              </label>
              <select
                value={auditConfig.shopId}
                onChange={(e) => {
                  setAuditConfig({ ...auditConfig, shopId: e.target.value, selectedStaffId: '' })
                  setAudits([])
                }}
                className="w-full px-4 py-3 border-2 border-primary-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white font-medium"
              >
                <option value="">Select shop</option>
                <option value="all">All shops</option>
                {shops.map(s => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          </div>
          {(!auditConfig.date || !auditConfig.shopId) && (
            <p className="text-xs text-gray-500 mt-2">Select date and shop to load team members</p>
          )}
        </div>

        {/* Step 3: Staff Selection - Required when NOT in rate_all mode */}
        {auditConfig.date && auditConfig.shopId && (
          <div className="mt-4 p-4 bg-white rounded-lg border border-primary-200">
            <label className="block text-sm font-semibold text-gray-700 mb-3">
              {isRateAllMode
                ? `Team in shop (${filteredStaff.length}) — staff selection optional when using rate-all category`
                : `Select Staff Member — ${filteredStaff.length} staff member${filteredStaff.length !== 1 ? 's' : ''} found`}
            </label>
            {filteredStaff.length > 0 ? (
              <div className="max-h-72 overflow-y-auto border border-gray-200 rounded-lg p-3">
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
                  {filteredStaff.map(s => {
                    const isSelected = auditConfig.selectedStaffId === s.id.toString()
                    const staffLevel = s.current_level || s.currentLevel || '—'
                    // Derive shop name: find if this staff member has any audit tied to a shop-type category
                    const staffShopNames = (() => {
                      if (!s.shop_ids || !Array.isArray(s.shop_ids) || s.shop_ids.length === 0) return null
                      return s.shop_ids
                        .map(sid => categories.find(c => Number(c.id) === Number(sid))?.name)
                        .filter(Boolean)
                        .join(', ')
                    })()
                    return (
                      <button
                        key={s.id}
                        type="button"
                        onClick={() => {
                          const staffIdStr = s.id.toString()
                          setAuditConfig({ ...auditConfig, selectedStaffId: staffIdStr })
                          setFilters({ ...filters, staffId: staffIdStr })
                        }}
                        className={`text-left p-3 rounded-lg border-2 transition-all ${isSelected
                          ? 'border-primary-500 bg-primary-50 shadow-md'
                          : 'border-gray-200 bg-gray-50 hover:border-primary-300 hover:bg-primary-50/50'
                          }`}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex-1 min-w-0">
                            <div className="flex items-center gap-2 overflow-hidden">
                              <span className={`font-bold truncate ${isSelected ? 'text-primary-800' : 'text-gray-900'}`}>
                                {s.name}
                              </span>
                              {staffShopNames && (
                                <span className="text-[9px] px-1.5 py-0.5 bg-indigo-600 text-white rounded font-black whitespace-nowrap uppercase tracking-tighter">
                                  {staffShopNames}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                              <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${isSelected ? 'bg-primary-200 text-primary-700' : 'bg-blue-100 text-blue-700'
                                }`}>
                                Level {staffLevel}
                              </span>
                            </div>
                          </div>
                          {isSelected && (
                            <CheckCircle className="w-5 h-5 text-primary-600 flex-shrink-0 ml-2" />
                          )}
                        </div>
                      </button>
                    )
                  })}
                </div>
              </div>
            ) : (
              <div className="text-sm text-gray-600 space-y-1 rounded-lg border border-amber-200 bg-amber-50/80 p-3">
                <p className="font-medium text-amber-900">{t('no_staff_for_shop')}</p>
                <p className="text-gray-600">{t('assign_staff_to_shop_hint')}</p>
              </div>
            )}
            {auditConfig.selectedStaffId && (
              <p className="text-xs text-primary-600 mt-3 font-medium">
                ✓ Staff member selected. Viewing audits below.
              </p>
            )}
          </div>
        )}

        {auditConfig.date && auditConfig.shopId && Number.isFinite(auditDayStaffId) && auditDayStaffId > 0 && (
          <div className="mt-4 flex flex-wrap items-center gap-3 p-4 bg-white rounded-lg border border-primary-200">
            <span className="text-sm font-semibold text-gray-700">{t('audit_day') || 'Audit day'}</span>
            {isAuditDayOpen ? (
              <>
                <motion.button
                  type="button"
                  whileTap={{ scale: 0.97 }}
                  disabled={togglingAuditDay}
                  onClick={() => patchAuditDayOpen()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50 bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100"
                  title={
                    t('close_audit_day_hint') ||
                    'Close session — locks the tasks audited so far'
                  }
                >
                  <Lock className="w-3.5 h-3.5" />
                  {togglingAuditDay ? t('loading') : t('close_session') || 'Close session'}
                </motion.button>
                <span className="text-xs text-gray-500">
                  {t('audit_session_open_hint') ||
                    'Session is open — audited tasks can still be changed. Closing locks them; tasks not yet audited stay open.'}
                </span>
              </>
            ) : (
              <>
                <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                  <Lock className="w-3.5 h-3.5" />
                  {t('audit_session_closed') || 'Previous session closed'}
                </span>
                <span className="text-xs text-gray-500">
                  {t('audit_session_closed_hint') ||
                    'Tasks audited in the closed session are locked. You can audit the remaining tasks — this starts a new session.'}
                </span>
              </>
            )}
          </div>
        )}

        {/* Optional Filters - Category filter can enable rate_all mode */}
        {auditConfig.date && auditConfig.shopId && (
          <div className="mt-4 pt-4 border-t border-gray-200">
            <h3 className="text-sm font-semibold text-gray-700 mb-3">Optional Filters</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {/* Category Filter - Optional */}
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  Filter by Category (Optional)
                </label>
                <select
                  value={filters.categoryId}
                  onChange={(e) =>
                    setFilters({
                      ...filters,
                      categoryId: e.target.value,
                      subcategoryId: '',
                      taskId: ''
                    })
                  }
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 text-sm"
                >
                  <option value="">All Categories</option>
                  {filteredCategoriesForDropdown.map(cat => (
                    <option key={cat.id} value={cat.id}>
                      {cat.name}{cat.rate_all_employees ? ' (Rate all)' : ''}
                    </option>
                  ))}
                </select>
              </div>

              {/* Subcategory Filter - Only visible when Category is selected */}
              {filters.categoryId && (
                <div>
                  <label className="block text-xs font-medium text-gray-600 mb-1">
                    Filter by Subcategory (Optional)
                  </label>
                  <select
                    value={filters.subcategoryId}
                    onChange={(e) =>
                      setFilters({
                        ...filters,
                        subcategoryId: e.target.value,
                        taskId: ''
                      })
                    }
                    className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 text-sm"
                  >
                    <option value="">All Subcategories</option>
                    {getSubcategoriesForFilter().map(sub => (
                      <option key={sub.id} value={sub.id}>
                        {sub.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* Status Filter */}
              <div>
                <label className="block text-xs font-medium text-gray-600 mb-1">
                  Filter by Status
                </label>
                <select
                  value={filters.status}
                  onChange={(e) => setFilters({ ...filters, status: e.target.value })}
                  className="w-full px-3 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 text-sm"
                >
                  <option value="all">All Status</option>
                  <option value="pending">Pending</option>
                  <option value="completed">Completed</option>
                </select>
              </div>
            </div>
          </div>
        )}

        {/* Warning if required fields not selected */}
        {(!auditConfig.date || !auditConfig.shopId || (!isRateAllMode && !auditConfig.selectedStaffId)) && (
          <div className="mt-4 p-3 bg-yellow-50 border border-yellow-200 rounded-lg">
            <p className="text-sm text-yellow-800">
              {!auditConfig.date && <><strong>Step 1:</strong> Select a date.</>}
              {auditConfig.date && !auditConfig.shopId && <><strong>Step 2:</strong> Select a shop to load team members.</>}
              {auditConfig.date && auditConfig.shopId && !isRateAllMode && !auditConfig.selectedStaffId && (
                <><strong>Step 3:</strong> Select a staff member, or select a category with &quot;Rate all employees&quot; linked to this shop.</>
              )}
            </p>
          </div>
        )}
      </div>

      {/* Audits/Tasks Table - Show when date+shop and (staff selected OR rate_all mode) */}
      {auditConfig.date && auditConfig.shopId && (auditConfig.selectedStaffId || isRateAllMode) ? (
        <>
          {/* Display Date, Shop, and optionally Staff Info */}
          <div className="bg-white rounded-2xl shadow-lg p-4 mb-4">
            <div className="flex flex-wrap items-center gap-4">
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-gray-700">{t('date')}:</span>
                <span className="px-3 py-1 bg-primary-100 text-primary-700 rounded-lg text-sm font-medium">
                  {new Date(auditConfig.date).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' })}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-gray-700">{t('shop')}:</span>
                <span className="px-3 py-1 bg-indigo-100 text-indigo-700 rounded-lg text-sm font-medium">
                  {isAllShops ? 'All shops' : (shops.find(s => Number(s.id) === Number(auditConfig.shopId))?.name || '—')}
                </span>
              </div>
              {auditConfig.selectedStaffId && !isRateAllMode && (() => {
                const selectedS = filteredStaff.find(s => s.id.toString() === auditConfig.selectedStaffId)
                const shopNames = selectedS?.shop_ids?.length
                  ? selectedS.shop_ids.map(sid => categories.find(c => Number(c.id) === Number(sid))?.name).filter(Boolean).join(', ')
                  : null
                return selectedS ? (
                  <>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-gray-700">{t('team_member') || 'Team member'}:</span>
                      <span className="px-3 py-1 bg-green-100 text-green-700 rounded-lg text-sm font-medium">
                        {selectedS.name}
                      </span>
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-semibold text-gray-700">{t('level_label')}:</span>
                      <span className="px-3 py-1 bg-blue-100 text-blue-700 rounded-lg text-sm font-medium">
                        Level {selectedS.current_level || selectedS.currentLevel || '—'}
                      </span>
                    </div>
                    {shopNames && (
                      <div className="flex items-center gap-2">
                        <span className="text-sm font-semibold text-gray-700">{t('shop')}:</span>
                        <span className="px-3 py-1 bg-indigo-100 text-indigo-700 rounded-lg text-sm font-medium">
                          {shopNames}
                        </span>
                      </div>
                    )}
                  </>
                ) : null
              })()}
            </div>
          </div>

          {isRateAllMode && rateAllInfo && (
            <div className="mb-4 p-3 bg-indigo-50 border border-indigo-200 rounded-lg">
              <p className="text-sm text-indigo-800">
                <strong>{t('rate_all_applies') || 'Rate all employees'}:</strong>{' '}
                Approving or rejecting a task applies to all team members in {rateAllInfo.shopNames}. Staff selection not required.
              </p>
            </div>
          )}

          <div className="mb-4">
            <input
              type="text"
              placeholder={t('search_in_table')}
              value={tableSearch}
              onChange={(e) => setTableSearch(e.target.value)}
              className="w-full lg:w-80 px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
            />
          </div>
          <p className="text-sm text-gray-600 mb-2">
            {t('auditing_table_hint') || 'Table shows full task text. Use Update to add photos and mark complete or incomplete.'}
          </p>
          <div className="w-full overflow-x-auto rounded-2xl -mx-1 px-1 sm:mx-0 sm:px-0 touch-pan-x">
          <CustomDataTable
            customStyles={{
              cells: {
                style: {
                  paddingLeft: '16px',
                  paddingRight: '16px',
                  paddingTop: '12px',
                  paddingBottom: '12px',
                  verticalAlign: 'top',
                  fontSize: '14px'
                }
              },
              rows: {
                style: {
                  minHeight: '48px'
                }
              }
            }}
            columns={[
              {
                name: t('category'),
                minWidth: '150px',
                selector: (row) => row.category_name || t('unknown'),
                sortable: true,
                cell: (row) => (
                  <span className="inline-block px-2.5 py-1.5 bg-primary-100 text-primary-700 rounded-lg text-xs font-semibold text-left whitespace-normal break-words leading-snug">
                    {row.category_name || t('unknown')}
                  </span>
                )
              },
              {
                name: t('subcategory'),
                minWidth: '160px',
                selector: (row) => row.subcategory_name || t('unknown'),
                sortable: true,
                cell: (row) => (
                  <span className="inline-block px-2.5 py-1.5 bg-indigo-100 text-indigo-700 rounded-lg text-xs font-semibold text-left whitespace-normal break-words leading-snug">
                    {row.subcategory_name || t('unknown')}
                  </span>
                )
              },
              {
                name: t('task'),
                minWidth: '220px',
                grow: 2,
                selector: (row) => row.task_details || '',
                sortable: true,
                cell: (row) => {
                  const text = row.task_details || t('no_description')
                  return (
                    <div className="min-w-0 w-full max-w-md py-1 pr-2">
                      <p
                        className="text-sm text-gray-800 leading-snug line-clamp-2 break-words"
                        title={text}
                      >
                        {text}
                      </p>
                    </div>
                  )
                }
              },
              {
                name: t('points'),
                width: '80px',
                minWidth: '80px',
                maxWidth: '90px',
                selector: (row) => Number(row.task_points ?? row.points ?? 0),
                sortable: true,
                cell: (row) => (
                  <div className="w-full flex justify-center sm:justify-end pr-1">
                    <span className="inline-flex min-w-[2.25rem] justify-center text-sm font-semibold text-primary-600 tabular-nums whitespace-nowrap">
                      {row.task_points ?? row.points ?? 0}
                    </span>
                  </div>
                )
              },
              {
                name: t('reference_photo') || 'Reference',
                width: '120px',
                selector: (row) => row.reference_photo || '',
                cell: (row) => {
                  const refPath = row.reference_photo
                  const refUrl = refPath ? getImageUrl(refPath) : null
                  if (!refUrl) {
                    return <span className="text-gray-400 text-xs">—</span>
                  }
                  return (
                    <div className="flex justify-center w-full group/ref">
                      <div className="relative">
                        <div className="w-14 h-14 rounded-xl overflow-hidden border-2 border-slate-200 shadow-sm transition-all group-hover/ref:border-primary-400">
                          <img src={refUrl} alt="" className="w-full h-full object-cover" />
                        </div>
                        <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-3 z-[999] opacity-0 group-hover/ref:opacity-100 transition-all duration-300 pointer-events-none scale-90 group-hover/ref:scale-100">
                          <div className="bg-white p-2 rounded-2xl shadow-2xl border border-slate-200 w-52 h-52 overflow-hidden ring-4 ring-white">
                            <img src={refUrl} className="w-full h-full object-contain rounded-lg" alt="" />
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                },
                allowOverflow: true,
                button: true
              },
              {
                name: t('uploaded_image') || 'Audit photo',
                width: '100px',
                minWidth: '100px',
                cell: (row) => {
                  const rowShopMeta = !isRateAllMode ? getRateAllShopCompleteMeta(row) : null
                  const evidencePath = isRateAllMode
                    ? rateAllTaskPhotos[row.id]
                    : rowShopMeta
                      ? (rateAllTaskPhotos[rowShopMeta.taskId] ?? row.audit_photo)
                      : row.audit_photo
                  const previewUrl = evidencePath ? getImageUrl(evidencePath) : null
                  if (!previewUrl) {
                    return <span className="text-gray-400 text-xs block text-center">—</span>
                  }
                  return (
                    <div className="flex justify-center w-full group/photo">
                      <div className="relative">
                        <div className="w-14 h-14 rounded-xl overflow-hidden border-2 border-slate-200 shadow-sm">
                          <img src={previewUrl} alt="" className="w-full h-full object-cover" />
                        </div>
                        <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-3 z-[999] opacity-0 group-hover/photo:opacity-100 transition-all duration-300 pointer-events-none scale-90 group-hover/photo:scale-100">
                          <div className="bg-white p-2 rounded-2xl shadow-2xl border border-slate-200 w-52 h-52 overflow-hidden ring-4 ring-white">
                            <img src={previewUrl} className="w-full h-full object-contain rounded-lg" alt="" />
                          </div>
                        </div>
                      </div>
                    </div>
                  )
                },
                allowOverflow: true,
                button: true
              },
              {
                name: t('status'),
                width: '120px',
                selector: (row) => displayStatus(row.status ?? row.Status ?? 'pending'),
                sortable: true,
                cell: (row) => {
                  const s = row.status ?? row.Status ?? 'pending'
                  return (
                    <span
                      className={`px-3 py-1 rounded-full text-xs font-medium whitespace-nowrap ${s === 'completed'
                        ? 'bg-green-100 text-green-700'
                        : 'bg-yellow-100 text-yellow-700'
                        }`}
                    >
                      {displayStatus(s)}
                    </span>
                  )
                }
              },
              {
                name: t('updated_by'),
                selector: (row) => row.audited_by_username || row.audited_by_user_id || 'N/A',
                sortable: true,
                cell: (row) => {
                  // Handle empty string, null, undefined, or missing username
                  // Also specifically check for literal string "NULL" from DB dumps
                  const rawName = String(row.audited_by_username || '').trim()
                  const isNullString = rawName.toUpperCase() === 'NULL' || rawName === ''
                  
                  const username = !isNullString
                    ? row.audited_by_username
                    : (row.audited_by_user_id ? `User ${row.audited_by_user_id}` : 'N/A')

                  return (
                    <div>
                      <span className="text-sm font-medium text-gray-800">{username}</span>
                      {row.last_audited_at && (
                        <p className="text-xs text-gray-500 mt-1">
                          {new Date(row.last_audited_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
                        </p>
                      )}
                    </div>
                  )
                }
              },

              {
                name: t('actions'),
                minWidth: '108px',
                cell: (row) => {
                  const rowTask = Number(row.task_id ?? row.taskId)
                  const idx = Number.isFinite(rowTask)
                    ? tableData.findIndex((r) => Number(r.task_id ?? r.taskId) === rowTask)
                    : tableData.findIndex((r) => Number(r.id) === Number(row.id))
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        if (idx >= 0) setTaskWorkIndex(idx)
                      }}
                      disabled={idx < 0}
                      className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-primary-600 text-white text-xs font-semibold hover:bg-primary-700 shadow-sm whitespace-nowrap disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-primary-600"
                      title={t('open_task') || 'Open task to update'}
                    >
                      <Edit3 className="w-4 h-4 shrink-0" />
                      <span className="hidden sm:inline">{t('update') || 'Update'}</span>
                    </button>
                  )
                },
                ignoreRowClick: true,
                allowOverflow: true,
                button: true
              }
            ]}
            data={tableData}
            keyField={isRateAllMode ? 'id' : 'task_id'}
            loading={loading}
            pagination
            paginationPerPage={tablePerPage}
            paginationRowsPerPageOptions={[10, 20, 50, 100]}
            paginationDefaultPage={tablePage}
            onChangePage={(page) => setTablePage(page)}
            onChangeRowsPerPage={(perPage, page) => {
              setTablePerPage(perPage)
              setTablePage(page)
            }}
            subHeader
            subHeaderComponent={
              <div className="text-sm text-gray-600">
                {tableData.length} {t('records')}
              </div>
            }
          />
          </div>
        </>
      ) : (
        <div className="bg-white rounded-2xl shadow-lg p-12 text-center">
          <div className="text-gray-400 mb-4">
            <CheckCircle className="w-16 h-16 mx-auto" />
          </div>
          <h3 className="text-xl font-semibold text-gray-700 mb-2">{t('no_audits_to_display')}</h3>
          <p className="text-gray-500">
            {!auditConfig.date && 'Select a date to begin.'}
            {auditConfig.date && !auditConfig.shopId && 'Select a shop to load team members.'}
            {auditConfig.date && auditConfig.shopId && 'Select a staff member, or a category with &quot;Rate all employees&quot; linked to this shop.'}
          </p>
        </div>
      )}

      <ModalPortal>
      {workRow && taskWorkIndex != null && (
        <div
          className="fixed inset-0 z-[60] flex items-center justify-center bg-slate-900/40 backdrop-blur-[2px] p-4 sm:p-6"
          role="dialog"
          aria-modal="true"
          aria-labelledby="auditing-task-work-title"
          onClick={() => setTaskWorkIndex(null)}
        >
          <motion.div
            initial={{ scale: 0.95, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            className="bg-white flex flex-col h-auto max-h-[90vh] w-full max-w-2xl rounded-2xl shadow-2xl overflow-hidden border border-slate-100"
            onClick={(e) => e.stopPropagation()}
          >
            {(() => {
              const { canEdit } = getRowEditContext(workRow)
              const shopCompleteMeta = getRateAllShopCompleteMeta(workRow)
              const useCompleteForShop = isRateAllMode || Boolean(shopCompleteMeta)
              const shopTaskId = isRateAllMode
                ? Number(workRow.id)
                : shopCompleteMeta
                  ? shopCompleteMeta.taskId
                  : Number(workRow.id)
              const evidencePath = isRateAllMode
                ? rateAllTaskPhotos[workRow.id]
                : shopCompleteMeta
                  ? (rateAllTaskPhotos[shopTaskId] ?? workRow.audit_photo)
                  : workRow.audit_photo
              const previewUrl = evidencePath ? getImageUrl(evidencePath) : null
              const refPath = workRow.reference_photo
              const refUrl = refPath ? getImageUrl(refPath) : null
              const photoKind = useCompleteForShop ? 'task' : 'audit'
              const photoEntityId = useCompleteForShop ? shopTaskId : workRow.id
              const uploadKey = photoUploadKey(photoKind, photoEntityId)
              const uploading = photoUploading.has(uploadKey)
              const inputId = `panel-${photoKind}-photo-${photoEntityId}`
              const isHidden = isRateAllMode
                ? taskActionHidden.has(Number(shopTaskId))
                : actionHiddenIds.has(Number(workRow.id))
              const pointsVal = workRow.task_points ?? workRow.points ?? 0
              const onPickFile = (e) => {
                const file = e.target.files?.[0]
                if (file) {
                  if (isRateAllMode) saveShopTaskEvidencePhoto(workRow.id, file, canEdit)
                  else if (shopCompleteMeta) {
                    saveShopTaskEvidencePhoto(shopCompleteMeta.taskId, file, canEdit, shopCompleteMeta.categoryId)
                  } else saveAuditEvidencePhoto(workRow.id, file, canEdit)
                }
                e.target.value = ''
              }
              return (
                <>
                  <div className="flex items-start justify-between gap-2 px-4 py-3 border-b border-gray-200 bg-slate-50 shrink-0">
                    <div className="min-w-0 flex-1">
                      <h2 id="auditing-task-work-title" className="text-base sm:text-lg font-bold text-gray-900">
                        {t('update_task') || 'Update task'}
                      </h2>
                      <p className="text-xs text-gray-500 mt-0.5">
                        {taskWorkIndex + 1} / {tableData.length}
                      </p>
                    </div>
                    <button
                      type="button"
                      className="text-2xl leading-none text-gray-500 hover:text-gray-800 w-10 h-10 flex items-center justify-center rounded-lg hover:bg-gray-100 shrink-0"
                      onClick={() => setTaskWorkIndex(null)}
                      aria-label="Close"
                    >
                      ×
                    </button>
                  </div>

                  <div className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden p-4 space-y-4 overscroll-contain">
                    <div className="flex flex-wrap gap-2 text-xs">
                      {workRow.category_name && (
                        <span className="px-2 py-1 rounded-lg bg-primary-100 text-primary-800 font-medium max-w-full break-words">
                          {workRow.category_name}
                        </span>
                      )}
                      {workRow.subcategory_name && (
                        <span className="px-2 py-1 rounded-lg bg-gray-100 text-gray-800 font-medium max-w-full break-words">
                          {workRow.subcategory_name}
                        </span>
                      )}
                      <span className="px-2 py-1 rounded-lg bg-blue-50 text-blue-800 font-semibold tabular-nums">
                        {t('points')}: {pointsVal}
                      </span>
                    </div>

                    <div className="min-w-0 w-full">
                      <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">{t('task')}</p>
                      <div className="rounded-xl border border-slate-200 bg-slate-50/90 p-3 sm:p-4 min-w-0">
                        <p
                          className="text-sm sm:text-base text-gray-900 whitespace-pre-wrap break-words leading-relaxed max-w-full"
                          style={{ overflowWrap: 'anywhere', textOverflow: 'clip' }}
                        >
                          {workRow.task_details || t('no_description')}
                        </p>
                      </div>
                    </div>

                    <div className="min-w-0 w-full">
                      <label className="block text-xs font-semibold text-gray-500 uppercase tracking-wide mb-2">
                        {t('comment') || 'Comment'}
                      </label>

                      {canEdit ? (
                        <textarea
                          value={getTaskCommentValue(workRow)}
                          onChange={(e) => {
                            const key = getTaskCommentKey(workRow)
                            setTaskCommentDrafts((prev) => ({
                              ...prev,
                              [key]: e.target.value
                            }))
                          }}
                          rows={3}
                          placeholder={t('add_comment') || 'Add comment or remarks here...'}
                          className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 focus:outline-none focus:ring-2 focus:ring-primary-500 resize-none"
                        />
                      ) : (
                        <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 min-h-[80px]">
                          <p className="text-sm text-gray-700 whitespace-pre-wrap break-words">
                            {getTaskCommentValue(workRow) || t('no_comment') || 'No comment added'}
                          </p>
                        </div>
                      )}
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                      <div className="space-y-2">
                        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest px-1">
                          {t('reference_photo') || 'Reference'}
                        </p>
                        <div className="rounded-2xl border-2 border-slate-100 overflow-hidden bg-slate-50 min-h-[160px] flex items-center justify-center shadow-inner">
                          {refUrl ? (
                            <img src={refUrl} alt="" className="w-full h-full max-h-64 object-contain" />
                          ) : (
                            <div className="flex flex-col items-center gap-2 text-slate-300">
                              <ImageIcon className="w-10 h-10" />
                              <span className="text-xs italic">{t('no_reference') || 'No reference photo'}</span>
                            </div>
                          )}
                        </div>
                      </div>
                      <div className="space-y-2">
                        <p className="text-xs font-bold text-gray-400 uppercase tracking-widest px-1">
                          {t('uploaded_image') || 'Audit photo'}
                        </p>
                        {!canEdit ? (
                          <div className="rounded-2xl border-2 border-slate-100 overflow-hidden bg-slate-50 min-h-[160px] flex items-center justify-center shadow-inner">
                            {previewUrl ? (
                              <img src={previewUrl} alt="" className="w-full h-full max-h-64 object-contain" />
                            ) : (
                              <span className="text-sm text-gray-400 italic">{t('no_photo') || 'No photo uploaded'}</span>
                            )}
                          </div>
                        ) : (
                          <label
                            htmlFor={inputId}
                            className={`block cursor-pointer group transition-all ${uploading ? 'pointer-events-none opacity-60' : 'hover:scale-[1.01] active:scale-[0.99]'}`}
                          >
                            <input
                              id={inputId}
                              type="file"
                              className="sr-only"
                              accept="image/*"
                              capture="environment"
                              disabled={uploading}
                              onChange={onPickFile}
                            />
                            <div className="rounded-2xl border-2 border-dashed border-primary-200 group-hover:border-primary-400 group-hover:bg-primary-50/30 transition-all min-h-[180px] flex flex-col items-center justify-center gap-3 p-4 bg-slate-50/50 shadow-sm relative overflow-hidden">
                              {uploading ? (
                                <div className="flex flex-col items-center gap-3">
                                  <div className="w-10 h-10 border-4 border-primary-100 border-t-primary-600 rounded-full animate-spin" />
                                  <span className="text-sm font-medium text-primary-600">Uploading...</span>
                                </div>
                              ) : previewUrl ? (
                                <>
                                  <img src={previewUrl} alt="" className="max-h-56 w-full object-contain rounded-xl" />
                                  <div className="absolute inset-x-0 bottom-0 bg-black/60 text-white py-2 text-center text-xs font-bold backdrop-blur-sm opacity-0 group-hover:opacity-100 transition-opacity">
                                    {t('tap_to_change') || 'Tap to change photo'}
                                  </div>
                                </>
                              ) : (
                                <>
                                  <div className="w-16 h-16 rounded-full bg-primary-100 flex items-center justify-center text-primary-600 group-hover:scale-110 transition-transform">
                                    <Camera className="w-8 h-8" />
                                  </div>
                                  <div className="text-center">
                                    <span className="block text-sm font-bold text-slate-700">
                                      {t('tap_to_upload_photo') || 'Take Audit Photo'}
                                    </span>
                                    <span className="text-[10px] text-slate-400 uppercase mt-1 block">
                                      Camera or Gallery
                                    </span>
                                  </div>
                                </>
                              )}
                            </div>
                          </label>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-1 border-t border-gray-100">
                      <span className="text-xs text-gray-500">{t('status')}</span>
                      <span
                        className={`px-3 py-1 rounded-full text-xs font-medium ${(workRow.status ?? '').toLowerCase() === 'completed'
                          ? 'bg-green-100 text-green-800'
                          : 'bg-yellow-100 text-yellow-800'
                          }`}
                      >
                        {displayStatus(workRow.status ?? workRow.Status ?? 'pending')}
                      </span>
                    </div>
                  </div>

                  <div className="border-t border-gray-200 bg-gray-50 p-3 sm:p-4 shrink-0 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <button
                        type="button"
                        disabled={taskWorkIndex <= 0}
                        onClick={() => setTaskWorkIndex((i) => Math.max(0, (i ?? 0) - 1))}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm font-medium text-gray-800 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50"
                      >
                        <ChevronLeft className="w-4 h-4" />
                        {t('previous') || 'Previous'}
                      </button>
                      <button
                        type="button"
                        disabled={taskWorkIndex >= tableData.length - 1}
                        onClick={() => setTaskWorkIndex((i) => Math.min(tableData.length - 1, (i ?? 0) + 1))}
                        className="inline-flex items-center gap-1 px-3 py-2 rounded-lg border border-gray-300 bg-white text-sm font-medium text-gray-800 disabled:opacity-40 disabled:cursor-not-allowed hover:bg-gray-50"
                      >
                        {t('next') || 'Next'}
                        <ChevronRight className="w-4 h-4" />
                      </button>
                    </div>

                    {canEdit && !isHidden && (
                      <div className="flex flex-wrap items-center justify-center gap-2">
                        <button
                          type="button"
                          onClick={async () => {
                            const comment = getTaskCommentValue(workRow)
                            const idx = taskWorkIndex
                            const lastIdx = tableData.length - 1
                            let ok = false
                            if (isRateAllMode) {
                              setTaskActionHidden((prev) => new Set([...prev, Number(shopTaskId)]))
                              try {
                                const aid = await resolveAuditIdForRateAllTask(workRow.id)
                                if (!aid) {
                                  toast.error(
                                    t('failed_to_update_audit') ||
                                      'Could not find an audit row for this task. Select a staff member or try again.'
                                  )
                                  ok = false
                                } else {
                                  ok = await handleStatusChange(aid, 'completed', comment)
                                }
                              } finally {
                                setTaskActionHidden((prev) => {
                                  const s = new Set(prev)
                                  s.delete(Number(shopTaskId))
                                  return s
                                })
                              }
                            } else {
                              ok = await handleStatusChange(workRow.id, 'completed', comment)
                            }
                            if (!ok) return
                            if (idx != null && idx < lastIdx) setTaskWorkIndex(idx + 1)
                            else setTaskWorkIndex(null)
                          }}
                          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-green-600 text-white text-sm font-semibold hover:bg-green-700 shadow-sm"
                        >
                          <CheckCircle className="w-5 h-5" />
                          {t('mark_completed')}
                        </button>
                        <button
                          type="button"
                          onClick={async () => {
                            const comment = getTaskCommentValue(workRow)
                            const idx = taskWorkIndex
                            const lastIdx = tableData.length - 1
                            let ok = false
                            if (isRateAllMode) {
                              setTaskActionHidden((prev) => new Set([...prev, Number(shopTaskId)]))
                              try {
                                const aid = await resolveAuditIdForRateAllTask(workRow.id)
                                if (!aid) {
                                  toast.error(
                                    t('failed_to_update_audit') ||
                                      'Could not find an audit row for this task. Select a staff member or try again.'
                                  )
                                  ok = false
                                } else {
                                  ok = await handleStatusChange(aid, 'pending', comment)
                                }
                              } finally {
                                setTaskActionHidden((prev) => {
                                  const s = new Set(prev)
                                  s.delete(Number(shopTaskId))
                                  return s
                                })
                              }
                            } else {
                              ok = await handleStatusChange(workRow.id, 'pending', comment)
                            }
                            if (!ok) return
                            if (idx != null && idx < lastIdx) setTaskWorkIndex(idx + 1)
                            else setTaskWorkIndex(null)
                          }}
                          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-red-100 text-red-800 text-sm font-semibold hover:bg-red-200 border border-red-200"
                        >
                          <XCircle className="w-5 h-5" />
                          {t('mark_incomplete')}
                        </button>
                      </div>
                    )}

                    {canEdit && isHidden && (
                      <p className="text-center text-xs text-gray-500">{t('loading') || 'Processing…'}</p>
                    )}

                    {!canEdit && (
                      <p className="text-center text-xs text-amber-700 bg-amber-50 rounded-lg py-2 px-3">
                        {t('audit_day_closed_task_locked') ||
                          'This task was audited in a closed session. It is locked and cannot be changed.'}
                      </p>
                    )}
                  </div>
                </>
              )
            })()}
          </motion.div>
        </div>
      )}

      {/* Modal */}
      {isModalOpen && (
        <motion.div
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
          onClick={() => {
            setIsModalOpen(false)
            setFormData({
              month: '',
              level: '',
              staffId: '',
              categoryId: '',
              subcategoryId: '',
              taskId: '',
              status: 'pending'
            })
          }}
        >
          <motion.div
            initial={{ scale: 0.9, opacity: 0 }}
            animate={{ scale: 1, opacity: 1 }}
            exit={{ scale: 0.9, opacity: 0 }}
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-l-2xl p-6 w-full max-w-2xl shadow-2xl max-h-[90vh] overflow-y-auto"
          >
            <h2 className="text-2xl font-bold text-gray-800 mb-6">{t('assign_audit')}</h2>
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Month Selection in Modal */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Month for Audit <span className="text-red-500">*</span>
                </label>
                <input
                  type="date"
                  value={formData.date || auditConfig.date}
                  onChange={(e) => setFormData({ ...formData, date: e.target.value })}
                  required
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                />
              </div>

              {/* Level Selection in Modal */}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  Level <span className="text-red-500">*</span>
                </label>
                <select
                  value={formData.level || auditConfig.level}
                  onChange={(e) => {
                    const level = e.target.value
                    setFormData({ ...formData, level, staffId: '' })
                    // Filter staff by level
                    const levelInt = parseInt(level)
                    const filtered = staff.filter(s => Number(s.current_level || s.currentLevel) === levelInt)
                    setFilteredStaff(filtered)
                  }}
                  required
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                  <option value="">Select Level</option>
                  {[1, 2, 3, 4, 5, 6].map(lvl => (
                    <option key={lvl} value={lvl}>Level {lvl}</option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  {t('select_staff_single')} <span className="text-red-500">*</span>
                </label>
                {(!formData.level && !auditConfig.level) ? (
                  <div className="border border-gray-300 rounded-lg p-4 bg-gray-50">
                    <p className="text-sm text-gray-500">Please select a level first to see staff members</p>
                  </div>
                ) : (
                  <div className="border border-gray-300 rounded-lg p-4 max-h-48 overflow-y-auto">
                    {(formData.level ? staff.filter(s => Number(s.current_level || s.currentLevel) === parseInt(formData.level)) : filteredStaff).map(s => (
                      <label key={s.id} className="flex items-center space-x-2 p-2 hover:bg-gray-50 rounded cursor-pointer">
                        <input
                          type="radio"
                          name="staff_selection"
                          checked={formData.staffId === s.id.toString()}
                          onChange={() => setFormData({ ...formData, staffId: s.id.toString() })}
                          className="w-4 h-4 text-primary-600 focus:ring-primary-500"
                        />
                        <span className="text-sm text-gray-700">{s.name} - {s.designation || 'N/A'}</span>
                      </label>
                    ))}
                  </div>
                )}
                {formData.staffId && (
                  <p className="text-xs text-primary-600 mt-2">
                    ✓ {t('staff_member_selected')}
                  </p>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  {t('category')} * (Optional - for task filtering)
                </label>
                <select
                  value={formData.categoryId}
                  onChange={(e) => {
                    setFormData({ ...formData, categoryId: e.target.value, subcategoryId: '', taskId: '' })
                  }}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                  <option value="">{t('select_category_short')} (Optional)</option>
                  {categories.map(cat => (
                    <option key={cat.id} value={cat.id}>{cat.name}</option>
                  ))}
                </select>
                <p className="text-xs text-gray-500 mt-1">Select a category to filter available tasks (optional)</p>
              </div>
              {formData.categoryId && rateAllInfo && formData.staffId && (
                <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-lg mb-3">
                  <p className="text-sm text-indigo-800">
                    {t('rate_all_applies_note') || 'Approving or rejecting this task will apply to all employees in the same shop(s)'}
                    {rateAllInfo.shopNames ? ` (${rateAllInfo.shopNames}).` : '.'}
                  </p>
                </div>
              )}
              {formData.categoryId && (
                <>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Subcategory *
                    </label>
                    <select
                      required={!!formData.categoryId}
                      value={formData.subcategoryId}
                      onChange={(e) => {
                        setFormData({ ...formData, subcategoryId: e.target.value, taskId: '' })
                      }}
                      disabled={!formData.categoryId}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:bg-gray-100"
                    >
                      <option value="">{t('select_subcategory_short')}</option>
                      {getFilteredSubcategories().map(sub => (
                        <option key={sub.id} value={sub.id}>{sub.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      {t('task')} * {formData.level || auditConfig.level ? `(Level ${formData.level || auditConfig.level} only)` : ''}
                    </label>
                    <select
                      required={!!formData.categoryId}
                      value={formData.taskId}
                      onChange={(e) => setFormData({ ...formData, taskId: e.target.value })}
                      disabled={!formData.subcategoryId}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:bg-gray-100"
                    >
                      <option value="">{t('select_task_short')}</option>
                      {getFilteredTasks().map(task => (
                        <option key={task.id} value={task.id}>
                          L{task.level} - {task.points} {t('points')} — {task.task_details || 'No description'}
                        </option>
                      ))}
                    </select>
                    {getFilteredTasks().length === 0 && formData.subcategoryId && (
                      <p className="text-xs text-yellow-600 mt-1">
                        No tasks found for Level {formData.level || auditConfig.level} in this subcategory
                      </p>
                    )}
                  </div>
                </>
              )}
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">
                  {t('status')} *
                </label>
                <select
                  required
                  value={formData.status}
                  onChange={(e) => setFormData({ ...formData, status: e.target.value })}
                  className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                >
                  <option value="pending">{t('pending')}</option>
                  <option value="completed">{t('completed')}</option>
                </select>
              </div>
              <div className="flex space-x-3 pt-4">
                <button
                  type="button"
                  onClick={() => {
                    setIsModalOpen(false)
                    setFormData({
                      month: '',
                      level: '',
                      staffId: '',
                      categoryId: '',
                      subcategoryId: '',
                      taskId: '',
                      status: 'pending'
                    })
                  }}
                  className="flex-1 px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
                >
                  {t('cancel')}
                </button>
                <button
                  type="submit"
                  className="flex-1 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors"
                >
                  {t('assign_audit')}
                </button>
              </div>
            </form>
          </motion.div>
        </motion.div>
      )}
      </ModalPortal>
    </div>
  )
}

export default AuditingSystem
