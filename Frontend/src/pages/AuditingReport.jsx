import { useEffect, useMemo, useState, useRef } from 'react'
import { motion } from 'framer-motion'
import toast from 'react-hot-toast'
import {
  FileText,
  Calendar,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ShoppingBag,
  CheckCircle,
  XCircle,
  Lock,
  CircleDashed,
  Image as ImageIcon,
  Camera
} from 'lucide-react'
// Auditing Report: exact copy of Reports.jsx; report reads use real-shop mode (see auditingReportService)
import { auditingReportService as reportService, staffService, branchService, categoryService } from '../services/apiService'
import CustomDataTable from '../components/DataTable'
import { useI18n } from '../i18n.jsx'
import { getImageUrl } from '../services/api'
import ModalPortal from '../components/ModalPortal'

const normalizeRole = (value) =>
  String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')

const getSessionRole = () => {
  const userRaw = typeof window !== 'undefined' ? localStorage.getItem('user') : null
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
  let roleName = ''
  let roleId = undefined
  try {
    if (userRaw) {
      const parsed = JSON.parse(userRaw)
      roleName = (parsed.role || parsed.role_name || parsed.roleName || parsed.name || '') || ''
      roleId = parsed.role_id ?? parsed.roleId
    }
  } catch {
    // ignore
  }
  if ((!roleName || roleName.length === 0) && token) {
    try {
      const parts = token.split('.')
      if (parts.length === 3) {
        const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))
        roleName = (payload.role || payload.role_name || payload.roleName || payload.name || roleName || '') || ''
        roleId = payload.role_id ?? payload.roleId ?? roleId
      }
    } catch {
      // ignore
    }
  }
  const normalized = normalizeRole(roleName)
  const isSuperAdmin = roleId === 1 || normalized === 'superadmin' || normalized === 'super admin'
  const isStaffUser = normalized.includes('employee') || normalized === 'staff' || normalized.includes('staff ')
  return { roleName, roleId, isSuperAdmin, isStaffUser }
}

const resolveTaskAuditState = (task) => {
  const fromApi = String(task?.audit_state || '').toLowerCase()
  if (fromApi === 'completed' || fromApi === 'incomplete' || fromApi === 'not_audited') {
    return fromApi
  }
  if (!task?.audit_id) return 'not_audited'
  if (String(task.audit_status || '').toLowerCase() === 'completed') return 'completed'
  if (task.last_audited_at || task.audited_by_username) return 'incomplete'
  return 'not_audited'
}

const AuditingReport = () => {
  const { t } = useI18n()
  const { isSuperAdmin, isStaffUser } = getSessionRole()

  const [loading, setLoading] = useState(true)
  const [reportData, setReportData] = useState([])
  const [branches, setBranches] = useState([])
  const [shops, setShops] = useState([])
  const [savingPaidId, setSavingPaidId] = useState(null)
  const [openDropdownId, setOpenDropdownId] = useState(null)
  const [lockedPaidStatus, setLockedPaidStatus] = useState(new Set())
  const dropdownRefs = useRef({})
  // Staff filter: searchable dropdown
  const [staffSearch, setStaffSearch] = useState('')
  const [staffMenuOpen, setStaffMenuOpen] = useState(false)
  const staffMenuRef = useRef(null)
  const staffInputRef = useRef(null)
  const [taskModalOpen, setTaskModalOpen] = useState(false)
  const [taskModalStaff, setTaskModalStaff] = useState(null)
  const [taskModalTasks, setTaskModalTasks] = useState([])
  const [taskModalLoading, setTaskModalLoading] = useState(false)
  /** Index into `filteredRows` for prev/next navigation while the task modal stays open */
  const [taskModalListIndex, setTaskModalListIndex] = useState(null)
  const [sharingStaffIds, setSharingStaffIds] = useState(() => new Set())
  const [togglingShowKeys, setTogglingShowKeys] = useState(() => new Set())
  const [togglingAuditDayKeys, setTogglingAuditDayKeys] = useState(() => new Set())

  // New state for date drill-down
  const [dateModalOpen, setDateModalOpen] = useState(false)
  const [availableDates, setAvailableDates] = useState([])
  const [dateModalLoading, setDateModalLoading] = useState(false)

  // Get current month as default (YYYY-MM format)
  const getCurrentMonth = () => {
    const now = new Date()
    const year = now.getFullYear()
    const month = String(now.getMonth() + 1).padStart(2, '0')
    return `${year}-${month}`
  }

  const getMonthDateBounds = (monthStr) => {
    if (!monthStr || !/^\d{4}-\d{2}$/.test(monthStr)) return { min: '', max: '' }
    const [y, m] = monthStr.split('-').map(Number)
    const lastDay = new Date(y, m, 0).getDate()
    return {
      min: `${monthStr}-01`,
      max: `${monthStr}-${String(lastDay).padStart(2, '0')}`
    }
  }

  const [filters, setFilters] = useState({
    month: getCurrentMonth(), // Default to current month
    startDate: '',
    endDate: '',
    level: '', // Optional level filter
    shopId: '', // Optional shop filter
    branchId: '', // Required branch filter for super admin (one branch at a time)
    staffId: '', // Optional staff filter (admins only, applied client-side)
    staffName: ''
  })
  const [accessWindow, setAccessWindow] = useState({
    restricted: false,
    start_date: '',
    end_date: '',
    shop_ids: []
  })

  useEffect(() => {
    fetchShops()
  }, [])

  useEffect(() => {
    const fetchAccessWindow = async () => {
      if (!isStaffUser) return
      try {
        const res = await reportService.getAccessWindow()
        const data = res?.data || {}
        const start = data.start_date || ''
        const end = data.end_date || ''
        const shopIds = Array.isArray(data.shop_ids) ? data.shop_ids.map(Number) : []
        setAccessWindow({
          restricted: !!data.restricted,
          start_date: start,
          end_date: end,
          shop_ids: shopIds
        })
        if (start) {
          setFilters((prev) => ({
            ...prev,
            month: prev.month || start.substring(0, 7),
            shopId: prev.shopId || (shopIds[0] ? String(shopIds[0]) : '')
          }))
        } else if (shopIds[0]) {
          setFilters((prev) => ({ ...prev, shopId: prev.shopId || String(shopIds[0]) }))
        }
      } catch (e) {
        toast.error(e?.response?.data?.error || 'Failed to load report access window')
      }
    }
    fetchAccessWindow()
  }, [isStaffUser])

  const fetchShops = async () => {
    try {
      const response = await categoryService.getAll()
      if (response && response.data) {
        // Filter for shops only
        const shopList = response.data.filter(c => c.is_shop === 1 || c.is_shop === true)
        setShops(shopList)
      }
    } catch (error) {
      console.error('Error fetching shops:', error)
    }
  }

  useEffect(() => {
    if (isSuperAdmin) {
      fetchBranches()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuperAdmin])

  // Super Admin default: "My scope" (no branch) so staff with branch_id NULL show in reports
  useEffect(() => {
    if (isSuperAdmin && (filters.branchId === undefined || filters.branchId === null)) {
      setFilters(prev => ({ ...prev, branchId: '' }))
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [branches, isSuperAdmin])


  useEffect(() => {
    // Super Admin with a specific branch selected: wait for branches to load so we have a valid id
    if (isSuperAdmin && branches.length === 0 && filters.branchId !== '' && filters.branchId != null) {
      return
    }
    console.log('useEffect triggered - fetching report with filters:', {
      month: filters.month,
      level: filters.level,
      branchId: filters.branchId,
      isSuperAdmin
    })
    fetchReport()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filters.month, filters.startDate, filters.endDate, filters.level, filters.branchId, filters.shopId, isSuperAdmin, branches.length])

  const monthBounds = useMemo(() => getMonthDateBounds(filters.month), [filters.month])

  const fetchBranches = async () => {
    try {
      const response = await branchService.getAll()
      if (response && response.data) {
        const branchesList = Array.isArray(response.data) ? response.data : []
        setBranches(branchesList)
        return branchesList
      }
      return []
    } catch (error) {
      console.error('Error fetching branches:', error)
      return []
    }
  }

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event) => {
      if (openDropdownId !== null) {
        const dropdownRef = dropdownRefs.current[openDropdownId]
        if (dropdownRef && !dropdownRef.contains(event.target)) {
          setOpenDropdownId(null)
        }
      }
    }

    document.addEventListener('mousedown', handleClickOutside)
    return () => {
      document.removeEventListener('mousedown', handleClickOutside)
    }
  }, [openDropdownId])

  // Close staff filter menu when clicking outside
  useEffect(() => {
    if (!staffMenuOpen) return
    const handleClickOutside = (event) => {
      if (staffMenuRef.current && !staffMenuRef.current.contains(event.target)) {
        setStaffMenuOpen(false)
        setStaffSearch('')
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [staffMenuOpen])

  const fetchReport = async (overrideBranchId = null, options = {}) => {
    const silent = options.silent === true
    try {
      const branchIdValue = overrideBranchId !== null ? overrideBranchId : filters.branchId
      // When branchId is '' or not set, backend will show staff with branch_id IS NULL (Super Admin scope)
      const hasBranchId = branchIdValue != null && branchIdValue !== '' && String(branchIdValue).trim() !== ''
      const branchIdParam = hasBranchId ? String(branchIdValue).trim() : undefined

      if (!silent) setLoading(true)
      console.log('Frontend - Fetching report with filters:', {
        month: filters.month,
        level: filters.level,
        branchId: filters.branchId,
        branchIdParam: branchIdParam,
        isSuperAdmin,
        hasBranchId
      })

      const hasStart = filters.startDate && String(filters.startDate).trim() !== ''
      const hasEnd = filters.endDate && String(filters.endDate).trim() !== ''
      if (hasStart !== hasEnd) {
        toast.error(t('date_range_both_required') || 'Please select both start and end date, or clear both')
        if (!silent) setLoading(false)
        return
      }

      const response = await reportService.getMonthlyReport(
        filters.month,
        filters.level || undefined,
        branchIdParam,
        filters.shopId || undefined,
        undefined,
        undefined,
        hasStart ? filters.startDate : undefined,
        hasEnd ? filters.endDate : undefined
      )

      if (response && response.data) {
        setReportData(Array.isArray(response.data) ? response.data : [])
      } else {
        setReportData([])
      }
    } catch (error) {
      console.error('Error fetching monthly report:', error)
      const errorMsg = error?.response?.data?.error || error?.message || 'Failed to load monthly report'
      toast.error(errorMsg)
      setReportData([])
    } finally {
      if (!silent) setLoading(false)
    }
  }

  const patchReportShare = async (staffId, action) => {
    const sid = Number(staffId)
    if (!Number.isFinite(sid) || sid <= 0) return
    if (sharingStaffIds.has(sid)) return
    setSharingStaffIds((prev) => new Set(prev).add(sid))
    try {
      const body = {
        action,
        ...(action === 'share' && filters.month ? { month: filters.month } : {}),
        ...(isSuperAdmin && filters.branchId !== '' && filters.branchId != null
          ? { branch_id: filters.branchId }
          : {})
      }
      await reportService.patchStaffReportShare(sid, body)
      toast.success(
        action === 'share'
          ? t('report_shared_success') || 'Report shared — staff can view this month in Reports'
          : t('report_unshared_success') || 'Report access removed for this staff member'
      )
      await fetchReport(null, { silent: true })
    } catch (error) {
      console.error(error)
      toast.error(error?.response?.data?.error || 'Failed to update report sharing')
    } finally {
      setSharingStaffIds((prev) => {
        const next = new Set(prev)
        next.delete(sid)
        return next
      })
    }
  }

  /** Show / hide this row in the Staff Auditing Report */
  const toggleRowShown = async (row) => {
    const key = row?.row_id
    if (!key || !row.report_date || togglingShowKeys.has(key)) return
    const nextShown = !row.shown_in_staff_report
    setTogglingShowKeys((prev) => new Set(prev).add(key))
    try {
      // Share / unshare this row only (staff / date / shop / auditor)
      await reportService.patchRowVisibility({
        staff_id: row.staff_id,
        report_date: row.report_date,
        shop_id: row.shop_id,
        auditor_id: row.row_auditor_id,
        shown: nextShown
      })
      toast.success(
        nextShown
          ? t('report_shared_success') || 'Row shared — it now appears in the Staff Auditing Report'
          : t('report_unshared_success') || 'Row unshared'
      )
      await fetchReport(null, { silent: true })
    } catch (error) {
      console.error(error)
      toast.error(error?.response?.data?.error || 'Failed to update Staff Auditing Report')
    } finally {
      setTogglingShowKeys((prev) => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })
    }
  }

  const auditDayRowKey = (row) =>
    row?.staff_id && row?.report_date ? `${row.staff_id}_${row.report_date}` : ''

  const patchAuditDayOpen = async (row) => {
    const key = auditDayRowKey(row)
    const staffId = Number(row?.staff_id)
    const auditDate = row?.report_date
    if (!key || !Number.isFinite(staffId) || !auditDate) return
    if (row?.audit_day_open === false || row?.audit_session_status === 'CLOSED') return
    if (togglingAuditDayKeys.has(key)) return
    setTogglingAuditDayKeys((prev) => new Set(prev).add(key))
    try {
      await reportService.patchAuditDayStatus({
        staff_id: staffId,
        audit_date: auditDate,
        action: 'close'
      })
      toast.success(
        t('audit_day_closed') || 'Audit period closed — all dates in this period are read-only'
      )
      await fetchReport(null, { silent: true })
    } catch (error) {
      console.error(error)
      toast.error(error?.response?.data?.error || 'Failed to close audit session')
    } finally {
      setTogglingAuditDayKeys((prev) => {
        const next = new Set(prev)
        next.delete(key)
        return next
      })
    }
  }

  const onPaidChange = async (staffId, nextValue) => {
    try {
      setSavingPaidId(staffId)

      // Call the API to update paid status
      const response = await staffService.updatePaidStatus(staffId, nextValue)

      // Update local state
      const updatedStatus = response?.data?.is_paid ?? (nextValue ? 1 : 0)
      setReportData((prev) =>
        prev.map((r) => (Number(r.staff_id) === Number(staffId) ? { ...r, is_paid: updatedStatus === 1 } : r))
      )

      // Lock the paid status after selection
      setLockedPaidStatus((prev) => new Set([...prev, staffId]))
      setOpenDropdownId(null)

      toast.success(t('paid_status_updated').replace('{status}', nextValue ? t('paid') : t('pending')))
    } catch (error) {
      console.error('Error updating paid status:', error)
      toast.error(error?.response?.data?.error || 'Failed to update paid status')
      // Refresh data
      await fetchReport(null, { silent: true })
    } finally {
      setSavingPaidId(null)
    }
  }

  // Staff filter options come from the loaded report; keep the selected one listed even if it has no rows
  const staffOptions = useMemo(() => {
    const byId = new Map()
    for (const r of Array.isArray(reportData) ? reportData : []) {
      if (r?.staff_id != null && !byId.has(String(r.staff_id))) {
        byId.set(String(r.staff_id), r.staff_name || '')
      }
    }
    if (filters.staffId && !byId.has(String(filters.staffId))) {
      byId.set(String(filters.staffId), filters.staffName)
    }
    return Array.from(byId, ([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
  }, [reportData, filters.staffId, filters.staffName])

  const filteredStaffOptions = useMemo(() => {
    const q = staffSearch.trim().toLowerCase()
    if (!q) return staffOptions
    return staffOptions.filter((s) => (s.name || '').toLowerCase().includes(q))
  }, [staffOptions, staffSearch])

  const selectStaff = (id) => {
    const name = staffOptions.find((s) => s.id === id)?.name || ''
    setFilters((f) => ({ ...f, staffId: id, staffName: name }))
    setStaffMenuOpen(false)
    setStaffSearch('')
    // Drop focus so the next click reopens the list with an empty search
    staffInputRef.current?.blur()
  }

  const filteredRows = useMemo(() => {
    const rows = (Array.isArray(reportData) ? reportData : []).filter(
      (r) => !filters.staffId || String(r.staff_id) === String(filters.staffId)
    )
    const dateSortKey = (row) => {
      if (!row?.report_date) return 0
      const ts = Date.parse(`${String(row.report_date).slice(0, 10)}T12:00:00`)
      return Number.isFinite(ts) ? ts : 0
    }
    return rows.sort((a, b) => {
      const aKey = dateSortKey(a)
      const bKey = dateSortKey(b)
      if (aKey !== bKey) return bKey - aKey
      return String(a.staff_name || '').localeCompare(String(b.staff_name || ''))
    })
  }, [reportData, filters.staffId])

  const distinctStaffCount = useMemo(() => {
    return new Set((filteredRows || []).map((r) => r.staff_id)).size
  }, [filteredRows])

  const visibleShops = useMemo(() => {
    if (!isStaffUser || !Array.isArray(accessWindow.shop_ids) || accessWindow.shop_ids.length === 0) return shops
    const allowed = new Set(accessWindow.shop_ids.map(Number))
    return shops.filter((s) => allowed.has(Number(s.id)))
  }, [isStaffUser, accessWindow.shop_ids, shops])

  const dedupedTaskModalTasks = useMemo(() => {
    if (!Array.isArray(taskModalTasks) || taskModalTasks.length === 0) return []

    const byTaskId = new Map()

    for (const task of taskModalTasks) {
      const taskId = Number(task.task_id)
      if (!Number.isFinite(taskId) || taskId <= 0) continue

      const existing = byTaskId.get(taskId)
      if (!existing) {
        byTaskId.set(taskId, task)
        continue
      }

      const existingCompleted = String(existing.audit_status || '').toLowerCase() === 'completed'
      const currentCompleted = String(task.audit_status || '').toLowerCase() === 'completed'
      if (currentCompleted && !existingCompleted) {
        byTaskId.set(taskId, task)
        continue
      }
      if (existingCompleted && !currentCompleted) continue

      const existingTs = new Date(existing.last_audited_at || existing.completed_at || 0).getTime()
      const currentTs = new Date(task.last_audited_at || task.completed_at || 0).getTime()
      if (currentTs > existingTs || (currentTs === existingTs && Number(task.audit_id || 0) > Number(existing.audit_id || 0))) {
        byTaskId.set(taskId, task)
      }
    }

    return Array.from(byTaskId.values()).sort((a, b) => {
      const order = { completed: 0, incomplete: 1, not_audited: 2 }
      const aState = resolveTaskAuditState(a)
      const bState = resolveTaskAuditState(b)
      const byState = (order[aState] ?? 3) - (order[bState] ?? 3)
      if (byState !== 0) return byState
      const aTs = new Date(a.last_audited_at || a.completed_at || 0).getTime()
      const bTs = new Date(b.last_audited_at || b.completed_at || 0).getTime()
      return bTs - aTs
    })
  }, [taskModalTasks])

  const taskModalSummary = useMemo(() => {
    const total = dedupedTaskModalTasks.length
    const completed = dedupedTaskModalTasks.filter((t) => resolveTaskAuditState(t) === 'completed').length
    const incomplete = dedupedTaskModalTasks.filter((t) => resolveTaskAuditState(t) === 'incomplete').length
    const notAudited = dedupedTaskModalTasks.filter((t) => resolveTaskAuditState(t) === 'not_audited').length
    return { total, completed, incomplete, notAudited }
  }, [dedupedTaskModalTasks])

  const handleRowClick = async (row) => {
    if (!row || !row.staff_id) return
    const idx = filteredRows.findIndex((r) => r.row_id === row.row_id)
    setTaskModalListIndex(idx >= 0 ? idx : null)
    setTaskModalStaff(row)
    // Row already tied to a specific audit day — open task list for that date directly
    if (row.report_date) {
      await onDateClicked(row.report_date, row.staff_id, row.shop_id)
      return
    }
    setDateModalLoading(true)
    setDateModalOpen(true)
    setAvailableDates([])

    try {
      const response = await reportService.getAuditDates(row.staff_id, filters.month, row.shop_id || filters.shopId || undefined)
      if (response && response.data) {
        setAvailableDates(Array.isArray(response.data) ? response.data : [])
      }
    } catch (error) {
      console.error('Error fetching audit dates:', error)
      toast.error('Failed to load audit dates')
    } finally {
      setDateModalLoading(false)
    }
  }

  const onDateClicked = async (date, staffIdOverride, shopIdOverride) => {
    // Keep date modal open, but show task modal over it or close date modal
    setTaskModalLoading(true)
    setTaskModalOpen(true)
    setTaskModalTasks([])

    try {
      const staffId = staffIdOverride ?? taskModalStaff?.staff_id
      if (!staffId) return
      const shopId = shopIdOverride ?? taskModalStaff?.shop_id ?? filters.shopId
      const response = await reportService.getStaffTasks(staffId, filters.month, shopId || undefined, date)
      if (response && response.data) {
        setTaskModalTasks(Array.isArray(response.data) ? response.data : [])
      }
    } catch (error) {
      console.error('Error fetching staff tasks:', error)
      toast.error('Failed to load tasks')
    } finally {
      setTaskModalLoading(false)
    }
  }

  const goAdjacentTaskModalRow = async (delta) => {
    if (taskModalLoading || taskModalListIndex == null) return
    const nextIdx = taskModalListIndex + delta
    if (nextIdx < 0 || nextIdx >= filteredRows.length) return
    const row = filteredRows[nextIdx]
    if (!row?.staff_id) return
    setTaskModalListIndex(nextIdx)
    setTaskModalStaff(row)
    if (row.report_date) {
      await onDateClicked(row.report_date, row.staff_id, row.shop_id)
      return
    }
    setTaskModalLoading(true)
    setTaskModalTasks([])
    try {
      const response = await reportService.getAuditDates(row.staff_id, filters.month, row.shop_id || filters.shopId || undefined)
      const list = Array.isArray(response?.data) ? response.data : []
      if (list.length === 1) {
        await onDateClicked(list[0].date, row.staff_id, row.shop_id)
      } else if (list.length === 0) {
        toast.error(t('no_data') || 'No audit dates for this staff member')
      } else {
        toast(
          t('multiple_dates_nav_hint') ||
            'This staff has several audit days this month. Close the arrows, pick their row in the table, then choose a date.',
          { duration: 5000 }
        )
      }
    } catch (error) {
      console.error('Error fetching audit dates:', error)
      toast.error('Failed to load audit dates')
    } finally {
      setTaskModalLoading(false)
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-500">{t('loading')} {t('reports').toLowerCase()}...</div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }} className="flex items-center justify-between">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 bg-primary-50 rounded-xl flex items-center justify-center">
            <FileText className="w-6 h-6 text-primary-700" />
          </div>
          <div>
            <h1 className="text-3xl font-bold text-gray-800">{t('auditing_report')}</h1>
            <p className="text-gray-600 mt-1">{t('auditing_report_desc')}</p>
          </div>
        </div>
      </motion.div>

      {/* Filters */}
      <div className="bg-white rounded-2xl shadow-lg p-4">
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5 gap-4">
          <div className="relative">
            <Calendar className="absolute left-3 top-[2.65rem] text-gray-400 w-5 h-5" />
            <label className="block text-sm font-medium text-gray-700 mb-2">
              {t('month')} <span className="text-red-500">*</span>
            </label>
            <input
              type="month"
              value={filters.month}
              onChange={(e) => {
                const nextMonth = e.target.value
                setFilters((f) => ({
                  ...f,
                  month: nextMonth,
                  startDate: '',
                  endDate: ''
                }))
              }}
              className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              {t('start_date') || 'Start date'} ({t('optional')})
            </label>
            <input
              type="date"
              value={filters.startDate}
              min={monthBounds.min}
              max={filters.endDate || monthBounds.max}
              onChange={(e) => setFilters((f) => ({ ...f, startDate: e.target.value }))}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              {t('end_date') || 'End date'} ({t('optional')})
            </label>
            <input
              type="date"
              value={filters.endDate}
              min={filters.startDate || monthBounds.min}
              max={monthBounds.max}
              onChange={(e) => setFilters((f) => ({ ...f, endDate: e.target.value }))}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              {t('level_label')} ({t('optional')})
            </label>
            <select
              value={filters.level}
              onChange={(e) => setFilters((f) => ({ ...f, level: e.target.value }))}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
            >
              <option value="">{t('all_levels')}</option>
              {[1, 2, 3, 4, 5, 6].map(lvl => (
                <option key={lvl} value={lvl}>{t('level_label')} {lvl}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">
              {t('shop')} ({t('optional')})
            </label>
            <div className="relative">
              <ShoppingBag className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
              <select
                value={filters.shopId}
                onChange={(e) => setFilters((f) => ({ ...f, shopId: e.target.value }))}
                className="w-full pl-10 pr-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 appearance-none bg-white"
              >
                <option value="">{t('all_shops') || 'All Shops'}</option>
                {visibleShops.map(shop => (
                  <option key={shop.id} value={shop.id}>{shop.name}</option>
                ))}
              </select>
              <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-gray-700">
                <ChevronDown className="h-4 w-4" />
              </div>
            </div>
          </div>
          {!isStaffUser && (
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                {t('staff_name')} ({t('optional')})
              </label>
              <div className="relative" ref={staffMenuRef}>
                <input
                  ref={staffInputRef}
                  type="text"
                  value={
                    staffMenuOpen
                      ? staffSearch
                      : filters.staffId
                        ? filters.staffName || t('unknown')
                        : t('all_staff') || 'All Staff'
                  }
                  placeholder={t('search_placeholder') || 'Search...'}
                  onFocus={() => {
                    setStaffSearch('')
                    setStaffMenuOpen(true)
                  }}
                  onChange={(e) => {
                    setStaffSearch(e.target.value)
                    setStaffMenuOpen(true)
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      setStaffMenuOpen(false)
                      setStaffSearch('')
                      e.currentTarget.blur()
                    } else if (e.key === 'Enter' && filteredStaffOptions.length === 1) {
                      selectStaff(filteredStaffOptions[0].id)
                    }
                  }}
                  className="w-full px-4 py-2 pr-8 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
                />
                <div className="pointer-events-none absolute inset-y-0 right-0 flex items-center px-2 text-gray-700">
                  <ChevronDown className="h-4 w-4" />
                </div>
                {staffMenuOpen && (
                  <ul className="absolute z-20 mt-1 w-full max-h-60 overflow-auto bg-white border border-gray-200 rounded-lg shadow-lg py-1">
                    {!staffSearch.trim() && (
                      <li
                        onMouseDown={(e) => { e.preventDefault(); selectStaff('') }}
                        className={`px-4 py-2 cursor-pointer hover:bg-gray-100 ${!filters.staffId ? 'font-medium text-primary-600' : 'text-gray-700'}`}
                      >
                        {t('all_staff') || 'All Staff'}
                      </li>
                    )}
                    {filteredStaffOptions.map((s) => (
                      <li
                        key={s.id}
                        onMouseDown={(e) => { e.preventDefault(); selectStaff(s.id) }}
                        className={`px-4 py-2 cursor-pointer hover:bg-gray-100 ${String(filters.staffId) === s.id ? 'font-medium text-primary-600' : 'text-gray-700'}`}
                      >
                        {s.name || t('unknown')}
                      </li>
                    ))}
                    {filteredStaffOptions.length === 0 && (
                      <li className="px-4 py-2 text-gray-500">{t('no_data_found') || 'No data found'}</li>
                    )}
                  </ul>
                )}
              </div>
            </div>
          )}
        </div>
        {(filters.startDate || filters.endDate) && (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span className="text-xs text-gray-500">
              {t('date_range_active') || 'Showing audit days within selected range'}
            </span>
            <button
              type="button"
              onClick={() => setFilters((f) => ({ ...f, startDate: '', endDate: '' }))}
              className="text-xs font-semibold text-primary-700 hover:text-primary-900 underline"
            >
              {t('clear_date_range') || 'Clear date range'}
            </button>
          </div>
        )}
      </div>

      {/* Summary Info */}
      {filters.month && (
        <div className="bg-gradient-to-r from-primary-50 to-blue-50 rounded-2xl shadow-lg p-4 border-2 border-primary-200">
          <div className="flex flex-wrap items-center gap-4 mb-3">
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-gray-700">{t('month')}:</span>
              <span className="px-3 py-1 bg-primary-100 text-primary-700 rounded-lg text-sm font-medium">
                {new Date(`${filters.month}-01`).toLocaleDateString('en-US', { month: 'long', year: 'numeric' })}
              </span>
            </div>
            {filters.startDate && filters.endDate && (
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-gray-700">{t('date_range') || 'Date range'}:</span>
                <span className="px-3 py-1 bg-indigo-100 text-indigo-700 rounded-lg text-sm font-medium">
                  {filters.startDate} — {filters.endDate}
                </span>
              </div>
            )}
            {filters.level && (
              <div className="flex items-center gap-2">
                <span className="text-sm font-semibold text-gray-700">{t('level_label')}:</span>
                <span className="px-3 py-1 bg-blue-100 text-blue-700 rounded-lg text-sm font-medium">
                  {t('level_label')} {filters.level}
                </span>
              </div>
            )}

            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-gray-700">{t('total_staff')}:</span>
              <span className="px-3 py-1 bg-green-100 text-green-700 rounded-lg text-sm font-medium">
                {distinctStaffCount} {t('staff').toLowerCase()}
                {distinctStaffCount !== 1 ? 's' : ''}
                {filteredRows.length !== distinctStaffCount && (
                  <span className="text-green-800/80 font-normal"> ({filteredRows.length} rows)</span>
                )}
              </span>
            </div>
            <div className="flex items-center gap-2">
              <span className="text-sm font-semibold text-gray-700">{t('total_bonus')}:</span>
              <span className="px-3 py-1 bg-yellow-100 text-yellow-700 rounded-lg text-sm font-medium">
                {filteredRows.reduce((sum, r) => sum + Number(r.bonus_increment ?? r.bonus_earned ?? 0), 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })} pts
              </span>
            </div>
          </div>
          <div className="text-xs text-gray-600 bg-white/50 rounded p-2">
            <strong>{t('note')}:</strong> {t('bonus_calculation_note')}
          </div>
        </div>
      )}

      {/* Table */}
      <CustomDataTable
        keyField="row_id"
        onRowClicked={handleRowClick}
        pointerOnHover
        defaultSortFieldId="report_date"
        defaultSortAsc={false}
        columns={[
          {
            name: t('staff_name'),
            selector: (row) => row.staff_name || t('unknown'),
            sortable: true,
            cell: (row) => (
              <div>
                <span className="text-sm font-medium text-gray-800">{row.staff_name || t('unknown')}</span>
                {row.designation ? <p className="text-xs text-gray-500">{row.designation}</p> : null}
              </div>
            )
          },
          {
            name: t('shop'),
            selector: (row) => row.shop_name || '',
            sortable: true,
            cell: (row) => <span className="text-sm text-gray-700">{row.shop_name || '—'}</span>
          },
          {
            id: 'report_date',
            name: t('date') || 'Audit date',
            selector: (row) => {
              if (!row.report_date) return 0
              const ts = Date.parse(`${String(row.report_date).slice(0, 10)}T12:00:00`)
              return Number.isFinite(ts) ? ts : 0
            },
            sortable: true,
            sortFunction: (rowA, rowB) => {
              const toKey = (row) => {
                if (!row?.report_date) return 0
                const ts = Date.parse(`${String(row.report_date).slice(0, 10)}T12:00:00`)
                return Number.isFinite(ts) ? ts : 0
              }
              return toKey(rowA) - toKey(rowB)
            },
            cell: (row) =>
              row.report_date ? (
                <span className="text-sm text-gray-800">
                  {new Date(row.report_date + 'T12:00:00').toLocaleDateString('en-US', {
                    year: 'numeric',
                    month: 'short',
                    day: 'numeric'
                  })}
                </span>
              ) : (
                <span className="text-sm text-gray-400">—</span>
              )
          },
          {
            name: t('currentLevel'),
            selector: (row) => row.current_level || 1,
            sortable: true,
            cell: (row) => (
              <span className="px-3 py-1 bg-blue-100 text-blue-700 rounded-full text-xs font-medium">
                {t('level_label')} {row.current_level || 1}
              </span>
            )
          },
          {
            name: t('days_until_promotion'),
            selector: (row) => row.days_until_promotion !== null && row.days_until_promotion !== undefined ? row.days_until_promotion : -1,
            sortable: true,
            cell: (row) => {
              const days = row.days_until_promotion
              if (days === null || days === undefined) {
                return <span className="text-sm text-gray-400">N/A</span>
              }
              if (days <= 0) {
                return (
                  <span className="px-3 py-1 bg-green-100 text-green-700 rounded-full text-xs font-medium">
                    {t('promotion_eligible')}
                  </span>
                )
              }
              return (
                <span className="text-sm font-semibold text-blue-600">
                  {days} {t('days')}
                </span>
              )
            }
          },
          {
            name: t('audited_by'),
            selector: (row) => row.auditor_name || 'N/A',
            sortable: true,
            cell: (row) => (
              <div>
                <span className="text-sm font-medium text-gray-800">{row.auditor_name || 'N/A'}</span>
                {row.last_audited_at && (
                  <p className="text-xs text-gray-500 mt-1">
                    {new Date(row.last_audited_at).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' })}
                  </p>
                )}
              </div>
            )
          },
          {
            name: t('tasks_completed'),
            selector: (row) => Number(row.completed_tasks || 0),
            sortable: true,
            minWidth: '180px',
            cell: (row) => {
              const completed = Number(row.completed_tasks || 0)
              const incomplete = Number(row.incomplete_tasks || 0)
              const pool = Number(row.total_tasks || 0)
              const percent = pool > 0 ? ((completed / pool) * 100).toFixed(1) : 0
              const notAudited = Math.max(0, pool - completed - incomplete)
              return (
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-gray-800">
                    <span className="text-green-700">{completed}</span>
                    {' / '}
                    {pool}
                  </div>
                  <div className="text-xs text-gray-500">
                    {incomplete > 0 && (
                      <>
                        <span className="text-amber-700">{incomplete}</span>
                        {' '}{t('incomplete') || 'incomplete'}
                        {' · '}
                      </>
                    )}
                    {notAudited > 0 && (
                      <>
                        <span className="text-gray-700">{notAudited}</span>
                        {' '}{t('not_audited')}
                        {' · '}
                      </>
                    )}
                    {percent}%
                  </div>
                </div>
              )
            }
          },
          {
            name: t('new_tasks'),
            selector: (row) => Number(row.new_tasks || 0),
            sortable: true,
            minWidth: '230px',
            cell: (row) => {
              const newTasks = Number(row.new_tasks || 0)
              // Backend splits this row's own completed tasks: repeats of the staff's level and other-level tasks
              const alreadyDone = Number(row.repeat_tasks || 0)
              const otherLevel = Number(row.other_level_tasks || 0)
              const pool = Number(row.total_tasks || 0)
              return (
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-gray-800">
                    <span className={newTasks > 0 ? 'text-green-700' : ''}>{newTasks}</span> {t('new_label')}
                  </div>
                  {alreadyDone > 0 && (
                    <div className="text-xs text-gray-500">{alreadyDone} {t('already_done_this_month')}</div>
                  )}
                  {otherLevel > 0 && (
                    <div className="text-xs text-gray-500">{otherLevel} {t('other_level_no_bonus') || 'other level (no bonus)'}</div>
                  )}
                  {pool > 0 && (
                    <div className="text-xs text-gray-500">
                      {t('this_month')}: {Number(row.month_tasks || 0)}/{pool}
                    </div>
                  )}
                </div>
              )
            }
          },
          {
            name: t('bonus_earned'),
            selector: (row) => row.bonus_earned || 0,
            sortable: true,
            minWidth: '170px',
            cell: (row) => {
              const fmt = (n) => Number(n || 0).toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })
              const increment = Number(row.bonus_increment ?? 0)
              const newTasks = Number(row.new_tasks || 0)
              const pool = Number(row.total_tasks || 0)
              const previous = Math.max(0, Number(row.bonus_earned || 0) - increment)
              return (
                <div className="space-y-1">
                  <div className="text-sm font-semibold text-primary-700">{fmt(row.bonus_earned)} pts</div>
                  <div className="text-xs text-gray-500">
                    <span className={increment > 0 ? 'text-green-700 font-medium' : ''}>+{fmt(increment)} pts</span>
                    {pool > 0 && <> = {newTasks}/{pool} × {fmt(row.reward_amount)} pts</>}
                  </div>
                  {previous > 0 && (
                    <div className="text-xs text-gray-500">
                      {t('previous') || 'Previous'} {fmt(previous)} pts + {fmt(increment)} pts
                    </div>
                  )}
                </div>
              )
            }
          },
          ...(isStaffUser
            ? []
            : [
                // "Staff Auditing Report" Show/Hide column removed: "Share" (Staff report access)
                // now decides what appears in the Staff Auditing Report
                {
                  name: t('audit_day') || 'Audit day',
                  ignoreRowClick: true,
                  minWidth: '140px',
                  cell: (row) => {
                    if (!row.report_date) {
                      return <span className="text-xs text-gray-400">—</span>
                    }
                    const key = auditDayRowKey(row)
                    const busy = togglingAuditDayKeys.has(key)
                    const isOpen = row.audit_day_open !== false && row.audit_session_status !== 'CLOSED'
                    if (!isOpen) {
                      return (
                        <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg text-xs font-semibold bg-slate-100 text-slate-600 border border-slate-200">
                          <Lock className="w-3.5 h-3.5" />
                          {t('closed') || 'Closed'}
                        </span>
                      )
                    }
                    return (
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.97 }}
                        disabled={busy}
                        onClick={(e) => {
                          e.stopPropagation()
                          patchAuditDayOpen(row)
                        }}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors disabled:opacity-50 bg-amber-50 text-amber-800 border-amber-200 hover:bg-amber-100"
                        title={t('close_audit_day_hint') || 'Close audit period — locks all dates in this period'}
                      >
                        <Lock className="w-3.5 h-3.5" />
                        {busy ? t('loading') : t('close_period') || 'Close period'}
                      </motion.button>
                    )
                  }
                },
                {
                  name: t('report_access') || 'Staff report access',
                  ignoreRowClick: true,
                  minWidth: '200px',
                  cell: (row) => {
                    // Shared per row: only this row goes to the Staff Auditing Report / the staff member
                    if (!row.report_date) {
                      return <span className="text-xs text-gray-400">—</span>
                    }
                    const busy = togglingShowKeys.has(row.row_id)
                    const shared = Boolean(row.shown_in_staff_report)
                    const accessValue = shared ? 'share' : 'unshare'
                    return (
                      <motion.div className="relative min-w-[7.5rem]" onClick={(e) => e.stopPropagation()}>
                        <select
                          value={accessValue}
                          disabled={busy}
                          onChange={(e) => {
                            const next = e.target.value
                            if ((next === 'share') !== shared) toggleRowShown(row)
                          }}
                          className="w-full appearance-none pl-3 pr-8 py-1.5 rounded-lg text-xs font-semibold border border-slate-200 bg-slate-50 text-slate-800 focus:outline-none focus:ring-2 focus:ring-indigo-500 disabled:opacity-40 disabled:cursor-not-allowed cursor-pointer"
                          title={
                            shared
                              ? t('unshare_report') || 'Remove report access for this staff member'
                              : t('share_report_with_staff') || 'Allow this staff member to view their report for the selected month'
                          }
                        >
                          <option value="unshare">{t('unshare') || 'Unshare'}</option>
                          <option value="share">{t('share') || 'Share'}</option>
                        </select>
                        <ChevronDown className="pointer-events-none absolute right-2 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-slate-400" />
                      </motion.div>
                    )
                  }
                }
              ]),
          // Action column hidden as requested - payment status column removed
        ]}
        data={filteredRows}
        keyField="row_id"
        loading={loading}
        pagination
        paginationPerPage={20}
        paginationRowsPerPageOptions={[10, 20, 50, 100]}
        subHeader
        subHeaderComponent={
          <div className="text-sm text-gray-600">
            {filteredRows.length} {t('records')} — {t('click_row_task_list') || 'Click a row to view tasks by date'}
          </div>
        }
      />

      {/* Date Selection Modal */}
      <ModalPortal>
        {dateModalOpen && (
          <div
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4"
            onClick={() => setDateModalOpen(false)}
          >
            <div
              className="bg-white rounded-l-2xl shadow-xl max-w-md w-full max-h-[85vh] overflow-hidden flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-4 border-b border-gray-200 flex items-center justify-between">
                <h3 className="text-lg font-semibold text-gray-800">
                  {taskModalStaff?.staff_name} — Choose Date
                </h3>
                <button
                  onClick={() => setDateModalOpen(false)}
                  className="text-gray-500 hover:text-gray-700 text-2xl leading-none"
                >
                  ×
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-4">
                {dateModalLoading ? (
                  <div className="text-center py-8 text-gray-500">{t('loading')}</div>
                ) : availableDates.length === 0 ? (
                  <div className="text-center py-8 text-gray-500">No audits found for this month</div>
                ) : (
                  <div className="grid grid-cols-1 gap-2">
                    {availableDates.map((item) => (
                      <button
                        key={item.date}
                        onClick={() => onDateClicked(item.date)}
                        className="flex items-center justify-between p-4 rounded-xl border border-gray-100 bg-gray-50 hover:bg-primary-50 hover:border-primary-200 transition-all group"
                      >
                        <div className="flex items-center gap-4">
                          <div className="w-10 h-10 bg-white rounded-lg flex items-center justify-center text-primary-500 shadow-sm group-hover:bg-primary-500 group-hover:text-white transition-all">
                            <Calendar className="w-5 h-5" />
                          </div>
                          <div className="text-left">
                            <div className="font-semibold text-gray-800">
                              {new Date(item.date).toLocaleDateString('en-US', {
                                weekday: 'short',
                                year: 'numeric',
                                month: 'long',
                                day: 'numeric'
                              })}
                            </div>
                            <div className="flex items-center gap-3 mt-1">
                              <div className="flex items-center gap-1.5 px-2 py-0.5 bg-green-100 text-green-700 rounded-md text-[10px] font-bold uppercase tracking-wider">
                                <CheckCircle className="w-3 h-3" />
                                {item.completed_tasks} {t('completed') || 'completed'}
                              </div>
                              {Number(item.incomplete_tasks || 0) > 0 && (
                                <div className="flex items-center gap-1.5 px-2 py-0.5 bg-amber-100 text-amber-800 rounded-md text-[10px] font-bold uppercase tracking-wider">
                                  <XCircle className="w-3 h-3" />
                                  {item.incomplete_tasks} {t('incomplete') || 'incomplete'}
                                </div>
                              )}
                              <div className="text-[10px] font-bold text-primary-600 bg-primary-50 px-2 py-0.5 rounded-md uppercase tracking-wider">
                                {Number(item.bonus || 0).toFixed(2)} pts
                              </div>
                            </div>
                          </div>
                        </div>
                        <div className="w-8 h-8 rounded-full bg-white flex items-center justify-center text-primary-500 group-hover:bg-primary-500 group-hover:text-white transition-colors shadow-sm">
                          →
                        </div>
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </div>
        )}

        {/* Task List Modal */}
        {taskModalOpen && (
          <div
            className="fixed inset-0 bg-black/50 flex items-center justify-center z-[55] p-4"
            onClick={() => {
              setTaskModalOpen(false)
              setTaskModalListIndex(null)
            }}
          >
            <div
              className="bg-white rounded-2xl shadow-xl max-w-2xl w-full max-h-[85vh] overflow-hidden flex flex-col"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="p-4 border-b border-gray-200 flex items-center gap-2">
                <div className="flex flex-shrink-0 items-center gap-1">
                  {taskModalListIndex != null && filteredRows.length > 1 ? (
                    <>
                      <button
                        type="button"
                        aria-label={t('previous') || 'Previous row'}
                        disabled={taskModalLoading || taskModalListIndex <= 0}
                        onClick={(e) => {
                          e.stopPropagation()
                          goAdjacentTaskModalRow(-1)
                        }}
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-700 shadow-sm transition hover:bg-primary-50 hover:border-primary-300 hover:text-primary-700 disabled:pointer-events-none disabled:opacity-30"
                      >
                        <ChevronLeft className="h-5 w-5" />
                      </button>
                      <button
                        type="button"
                        aria-label={t('next') || 'Next row'}
                        disabled={taskModalLoading || taskModalListIndex >= filteredRows.length - 1}
                        onClick={(e) => {
                          e.stopPropagation()
                          goAdjacentTaskModalRow(1)
                        }}
                        className="flex h-9 w-9 items-center justify-center rounded-lg border border-gray-200 bg-white text-gray-700 shadow-sm transition hover:bg-primary-50 hover:border-primary-300 hover:text-primary-700 disabled:pointer-events-none disabled:opacity-30"
                      >
                        <ChevronRight className="h-5 w-5" />
                      </button>
                    </>
                  ) : null}
                </div>
                <h3 className="min-w-0 flex-1 text-lg font-semibold text-gray-800 truncate">
                  {taskModalStaff?.staff_name} — {t('tasks') || 'Tasks'} ({filters.month})
                  {taskModalSummary.total > 0 && (
                    <span className="ml-2 text-sm font-normal text-gray-500">
                      {taskModalSummary.completed}/{taskModalSummary.total}
                      {taskModalSummary.incomplete > 0 && (
                        <> · {taskModalSummary.incomplete} {t('incomplete') || 'incomplete'}</>
                      )}
                      {taskModalSummary.notAudited > 0 && (
                        <> · {taskModalSummary.notAudited} {t('not_audited') || 'not audited'}</>
                      )}
                    </span>
                  )}
                </h3>
                <button
                  type="button"
                  onClick={() => {
                    setTaskModalOpen(false)
                    setTaskModalListIndex(null)
                  }}
                  className="flex-shrink-0 text-gray-500 hover:text-gray-700 text-2xl leading-none px-1"
                  aria-label={t('close') || 'Close'}
                >
                  ×
                </button>
              </div>
              <div className="flex-1 overflow-y-auto p-4">
                {taskModalLoading ? (
                  <div className="text-center py-8 text-gray-500">{t('loading')}</div>
                ) : dedupedTaskModalTasks.length === 0 ? (
                  <div className="text-center py-8 text-gray-500">{t('no_data') || 'No tasks found'}</div>
                ) : (
                  <ul className="space-y-3">
                    {dedupedTaskModalTasks.map((task) => {
                      const auditState = resolveTaskAuditState(task)
                      const isCompleted = auditState === 'completed'
                      const isIncomplete = auditState === 'incomplete'
                      const rowClass = isCompleted
                        ? 'bg-green-50 border-green-200'
                        : isIncomplete
                          ? 'bg-yellow-50 border-yellow-200'
                          : 'bg-slate-50 border-slate-200'
                      const statusLabel = isCompleted
                        ? t('completed')
                        : isIncomplete
                          ? t('incomplete')
                          : t('not_audited') || 'Not audited'
                      const statusBadgeClass = isCompleted
                        ? 'bg-green-200 text-green-800'
                        : isIncomplete
                          ? 'bg-yellow-200 text-yellow-800'
                          : 'bg-slate-200 text-slate-700'
                      return (
                        <li
                          key={task.audit_id || task.task_id}
                          className={`flex items-start gap-3 p-3 rounded-lg border ${rowClass}`}
                        >
                          <span className="flex-shrink-0 mt-0.5">
                            {isCompleted ? (
                              <CheckCircle className="w-5 h-5 text-green-600" />
                            ) : isIncomplete ? (
                              <XCircle className="w-5 h-5 text-yellow-600" />
                            ) : (
                              <CircleDashed className="w-5 h-5 text-slate-400" />
                            )}
                          </span>
                          {/* Photos side-by-side */}
                          <div className="flex flex-shrink-0 gap-2">
                            {/* Reference photo */}
                            <div className="flex flex-col items-center gap-1 group/ref">
                              <span className="text-[10px] text-gray-400 font-bold uppercase tracking-tighter">Ref</span>
                              {task.reference_photo ? (
                                <div className="relative w-12 h-12 rounded-lg overflow-hidden border border-gray-200 shadow-sm cursor-help hover:border-primary-400 transition-all">
                                  <img src={getImageUrl(task.reference_photo)} alt="ref" className="w-full h-full object-cover" />
                                  {/* Large Hover Preview */}
                                  <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-50 opacity-0 group-hover/ref:opacity-100 transition-opacity pointer-events-none scale-90 group-hover/ref:scale-100">
                                    <div className="bg-white p-1 rounded-xl shadow-2xl border border-slate-200 w-44 h-44 overflow-hidden">
                                      <img src={getImageUrl(task.reference_photo)} className="w-full h-full object-cover rounded-lg" alt="ref larger" />
                                    </div>
                                  </div>
                                </div>
                              ) : (
                                <div className="w-12 h-12 rounded-lg bg-gray-50 flex items-center justify-center border border-dashed border-gray-200">
                                  <ImageIcon className="w-4 h-4 text-gray-300" />
                                </div>
                              )}
                            </div>

                            {/* Audit photo - The actual photo taken during audit */}
                            <div className="flex flex-col items-center gap-1 group/audit">
                              <span className="text-[10px] text-primary-500 font-bold uppercase tracking-tighter">Audit</span>
                              {task.audit_photo ? (
                                <div className="relative w-12 h-12 rounded-lg overflow-hidden border-2 border-primary-100 shadow-sm cursor-help hover:border-primary-500 transition-all">
                                  <img src={getImageUrl(task.audit_photo)} alt="audit" className="w-full h-full object-cover" />
                                  {/* Large Hover Preview */}
                                  <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-2 z-50 opacity-0 group-hover/audit:opacity-100 transition-opacity pointer-events-none scale-90 group-hover/audit:scale-100">
                                    <div className="bg-white p-1 rounded-xl shadow-2xl border border-slate-200 w-44 h-44 overflow-hidden">
                                      <img src={getImageUrl(task.audit_photo)} className="w-full h-full object-cover rounded-lg" alt="audit larger" />
                                    </div>
                                  </div>
                                </div>
                              ) : (
                                <div className="w-12 h-12 rounded-lg bg-slate-50 flex items-center justify-center border border-dashed border-slate-200">
                                  <Camera className="w-4 h-4 text-slate-300" />
                                </div>
                              )}
                            </div>
                          </div>
                          <div className="flex-1 min-w-0">
                            <p className="text-sm font-medium text-gray-800">{task.task_details || t('no_description')}</p>
                            <p className="text-xs text-gray-600 mt-1">
                              {task.category_name} {task.subcategory_name && `› ${task.subcategory_name}`} · {t('points')} {task.points || 0}
                            </p>
                            {task.audited_by_username && (
                              <p className="text-xs text-gray-500 mt-1">
                                {t('audited_by')}: {task.audited_by_username}
                              </p>
                            )}
                          </div>
                          <span
                            className={`px-2 py-1 rounded text-xs font-medium flex-shrink-0 ${statusBadgeClass}`}
                          >
                            {statusLabel}
                          </span>
                        </li>
                      )
                    })}
                  </ul>
                )}
              </div>
            </div>
          </div>
        )}
      </ModalPortal>
    </div>
  )
}

export default AuditingReport
