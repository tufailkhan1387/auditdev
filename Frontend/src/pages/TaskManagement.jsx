import { useState, useEffect, useRef } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Plus, Edit, Trash2, Search, Star, Upload, Download, Image as ImageIcon, X, Camera, Check } from 'lucide-react'
import toast from 'react-hot-toast'
import { taskService, categoryService, subcategoryService, auditService, jobRolesService } from '../services/apiService'
import CustomDataTable from '../components/DataTable'
import { useI18n } from '../i18n.jsx'
import { usePermissions } from '../hooks/usePermissions'
import { getImageUrl } from '../services/api'
import ModalPortal from '../components/ModalPortal'
import { useMemo } from 'react'

const TaskManagement = () => {
  const { t } = useI18n()
  const { canView, canCreate, canEdit, canDelete, isSuperAdmin, roleName } = usePermissions()
  const normalizedRole = (roleName || '').toLowerCase().trim()
  const isBranchManager = normalizedRole.includes('branch') && normalizedRole.includes('manager')
  const canImportExport = isSuperAdmin || isBranchManager
  const [tasks, setTasks] = useState([])
  const [loading, setLoading] = useState(true)
  const [deletingTaskIds, setDeletingTaskIds] = useState({})

  const [categories, setCategories] = useState([])
  const [subcategories, setSubcategories] = useState([])
  const [jobRoles, setJobRoles] = useState([])
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [isImportModalOpen, setIsImportModalOpen] = useState(false)
  const [editingTask, setEditingTask] = useState(null)
  const [searchTerm, setSearchTerm] = useState('')

  const [importing, setImporting] = useState(false)
  const fileInputRef = useRef(null)
  const dropdownRef = useRef(null)
  const [levelDropdownOpen, setLevelDropdownOpen] = useState(false)
  const [quickLevelEditingId, setQuickLevelEditingId] = useState(null)
  const [quickLevelData, setQuickLevelData] = useState([])
  const quickLevelRef = useRef(null)
  const [formData, setFormData] = useState({
    categoryId: '',
    subcategoryId: '',
    level: ['1'], job_role_id: '',
    points: '',
    task_details: '',
    reference_photo: null
  })
  const [photoPreview, setPhotoPreview] = useState(null)
  useEffect(() => {
    fetchMeta()
    fetchTasks()
  }, [])



  useEffect(() => {
    const handleClickOutside = (event) => {
      if (dropdownRef.current && !dropdownRef.current.contains(event.target)) {
        setLevelDropdownOpen(false)
      }
      if (quickLevelRef.current && !quickLevelRef.current.contains(event.target)) {
        setQuickLevelEditingId(null)
      }
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  const fetchJobRoles = async () => {
    try {
      const res = await jobRolesService.getAll()
      setJobRoles(Array.isArray(res?.data) ? res.data : [])
    } catch (error) {
      console.error('Error fetching job roles:', error)
    }
  }

  // Level numbers offered for a task: the job role's own levels, or 1-6 for tasks without a role
  const levelNumbersForRole = (roleId) => {
    const role = jobRoles.find((r) => String(r.id) === String(roleId))
    if (!role) return [1, 2, 3, 4, 5, 6]
    return role.levels.map((l) => Number(l.level_number)).sort((a, b) => a - b)
  }

  const fetchMeta = async () => {
    fetchJobRoles()
    try {
      setLoading(true)
      const [categoriesRes, subcategoriesRes] = await Promise.all([
        categoryService.getAll(),
        subcategoryService.getAll()
      ])

      if (categoriesRes?.data) {
        setCategories(Array.isArray(categoriesRes.data) ? categoriesRes.data : [])
      }

      if (subcategoriesRes?.data) {
        setSubcategories(Array.isArray(subcategoriesRes.data) ? subcategoriesRes.data : [])
      }
    } catch (error) {
      console.error('Error fetching data:', error)
      const status = error.response?.status
      const msg = error.response?.data?.message || error.response?.data?.error
      if (status === 401) {
        localStorage.removeItem('token')
        localStorage.removeItem('user')
        window.location.href = '/login'
        return
      }
      toast.error(msg || t('failed_to_fetch'))
    } finally {
      setLoading(false)
    }
  }

  const fetchTasks = async (silent = false) => {
    try {
      if (!silent) setLoading(true)
      const res = await taskService.getAll()
      setTasks(res.data || [])
    } catch (error) {
      console.error('Error fetching tasks:', error)
      toast.error('Failed to fetch tasks')
    } finally {
      if (!silent) setLoading(false)
    }
  }



  const filteredTasks = useMemo(() => {
    if (!searchTerm) return tasks
    const s = searchTerm.toLowerCase().trim()
    return tasks.filter(task =>
      (task.category_name || '').toLowerCase().includes(s) ||
      (task.subcategory_name || '').toLowerCase().includes(s) ||
      (task.task_details || '').toLowerCase().includes(s) ||
      (task.reference_photo || '').toLowerCase().includes(s)
    )
  }, [tasks, searchTerm])




  // Completed audits view removed (UI request)

  const getFilteredSubcategories = () => {
    if (!formData.categoryId) return []
    return subcategories.filter(sub =>
      sub.category_id === parseInt(formData.categoryId) ||
      sub.categoryId === parseInt(formData.categoryId)
    )
  }

  const handleSubmit = async (e) => {
    e.preventDefault()

    try {
      const levels = formData.level.map(l => parseInt(l))
      const pointsValue = parseInt(formData.points)

      if (levels.length === 0) {
        toast.error(t('select_level'))
        return
      }

      // Stricter validation
      if (!formData.categoryId || !formData.subcategoryId) {
        toast.error(`${t('category')}/${t('subcategory')} ${t('required').toLowerCase()}`)
        return
      }

      if (Number.isNaN(pointsValue) || pointsValue < 0) {
        toast.error(`${t('points')} ${t('required').toLowerCase()}`)
        return
      }

      // Require task details for all levels
      if (!formData.task_details || !formData.task_details.trim()) {
        toast.error(`${t('task_details')} ${t('required').toLowerCase()}`)
        return
      }

      const submitData = new FormData()
      submitData.append('category_id', parseInt(formData.categoryId))
      submitData.append('subcategory_id', parseInt(formData.subcategoryId))

      // Handle multiple levels
      levels.forEach(l => {
        submitData.append('level', l)
      })

      submitData.append('job_role_id', formData.job_role_id || '')
      submitData.append('points', pointsValue)
      submitData.append('task_details', formData.task_details.trim())

      if (formData.reference_photo instanceof File) {
        submitData.append('reference_photo', formData.reference_photo)
      } else if (typeof formData.reference_photo === 'string') {
        submitData.append('reference_photo', formData.reference_photo)
      }

      if (editingTask) {
        await taskService.update(editingTask.id, submitData)
        toast.success(`${t('task')} ${t('success_updated')}`)
      } else {
        await taskService.create(submitData)
        toast.success(`${t('task')} ${t('success_created')}`)
      }
      await fetchTasks(true)
      setIsModalOpen(false)
      setEditingTask(null)
      setFormData({
        categoryId: '',
        subcategoryId: '',
        level: ['1'], job_role_id: '',
        points: '',
        task_details: '',
        reference_photo: null
      })
      setPhotoPreview(null)
    } catch (error) {
      console.error('Error saving task:', error)
      toast.error(error.response?.data?.error || `${t('failed_to_save')} ${t('task').toLowerCase()}`)
    }
  }

  const handleEdit = (task) => {
    setEditingTask(task)
    setFormData({
      categoryId: (task.category_id || task.categoryId)?.toString() || '',
      subcategoryId: (task.subcategory_id || task.subcategory_id || task.subcategoryId)?.toString() || '',
      level: task.level ? String(task.level).split(',').filter(l => l.trim()) : ['1'],
      job_role_id: task.job_role_id ? String(task.job_role_id) : '',
      points: task.points?.toString() || '',
      task_details: task.task_details || '',
      reference_photo: task.reference_photo || null
    })
    setPhotoPreview(task.reference_photo || null)
    setIsModalOpen(true)
  }

  const handleDelete = async (id) => {
    if (window.confirm(`${t('confirm_delete')} ${t('task').toLowerCase()}?`)) {
      // Optimistic UI: remove row immediately, no page loader flicker
      const prevTasks = tasks
      setDeletingTaskIds((m) => ({ ...m, [id]: true }))
      setTasks((prev) => prev.filter((t) => t.id !== id))
      try {
        await taskService.delete(id)
        toast.success('Task deleted successfully')
      } catch (error) {
        console.error('Error deleting task:', error)
        toast.error(`${t('failed_to_delete')} ${t('task').toLowerCase()}`)
        // Restore UI state if delete fails
        setTasks(prevTasks)
      } finally {
        setDeletingTaskIds((m) => {
          const next = { ...m }
          delete next[id]
          return next
        })
        // Best-effort sync without showing loader
        fetchTasks(true).catch(() => {})
      }
    }
  }

  const handleDownloadSample = async () => {
    try {
      const response = await taskService.downloadSample()
      const contentType = (response.headers && response.headers['content-type']) || ''
      if (response.status !== 200 || !contentType.includes('text/csv')) {
        const text = response.data instanceof Blob ? await response.data.text() : (response.data || '')
        const errMsg = (typeof text === 'string' && text.startsWith('{') ? JSON.parse(text)?.error : null) || 'Invalid response'
        toast.error(errMsg || 'Failed to download sample CSV')
        return
      }
      const blob = response.data instanceof Blob ? response.data : new Blob([response.data], { type: 'text/csv' })
      const url = window.URL.createObjectURL(blob)
      const link = document.createElement('a')
      link.href = url
      link.download = 'tasks_import_sample.csv'
      document.body.appendChild(link)
      link.click()
      document.body.removeChild(link)
      window.URL.revokeObjectURL(url)
      toast.success('Sample CSV downloaded successfully')
    } catch (error) {
      console.error('Error downloading sample:', error)
      toast.error(error.response?.data?.error || 'Failed to download sample CSV')
    }
  }

  const handleFileSelect = (e) => {
    const file = e.target.files?.[0]
    if (file) {
      if (!file.name.endsWith('.csv')) {
        toast.error('Please select a CSV file')
        return
      }
      handleImport(file)
    }
  }

  const handleImport = async (file) => {
    try {
      setImporting(true)
      const response = await taskService.importTasks(file)

      if (response.data.errors && response.data.errors.length > 0) {
        // Show validation errors
        const errorMessages = response.data.errors.map((err, idx) =>
          `Row ${err.row}: ${err.error}`
        ).join('\n')
        toast.error(`Import failed with errors:\n${errorMessages}`, { duration: 5000 })
      } else {
        toast.success(response.data.message || `Successfully imported ${response.data.successCount} tasks`)
        await fetchTasks()
        setIsImportModalOpen(false)
        if (fileInputRef.current) {
          fileInputRef.current.value = ''
        }
      }
    } catch (error) {
      console.error('Error importing tasks:', error)
      if (error.response?.data?.errors) {
        const errorMessages = error.response.data.errors.map((err, idx) =>
          `Row ${err.row}: ${err.error}`
        ).join('\n')
        toast.error(`Import failed:\n${errorMessages}`, { duration: 5000 })
      } else {
        toast.error(error.response?.data?.error || 'Failed to import tasks')
      }
    } finally {
      setImporting(false)
    }
  }


  const renderStars = (level) => {
    return Array.from({ length: 6 }, (_, i) => (
      <Star
        key={i}
        className={`w-4 h-4 ${i < level ? 'fill-yellow-400 text-yellow-400' : 'text-gray-300'}`}
      />
    ))
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-500">{t('loading')} {t('tasks').toLowerCase()}...</div>
      </div>
    )
  }

  return (
    <div className="space-y-6">
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800">{t('tasks')}</h1>
          <p className="text-sm sm:text-base text-gray-600 mt-1">{t('manage_tasks')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {canImportExport && (
            <>
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={handleDownloadSample}
                className="bg-green-600 text-white px-3 sm:px-4 py-2 sm:py-3 rounded-lg sm:rounded-xl flex items-center justify-center space-x-2 shadow-lg hover:bg-green-700 transition-colors text-sm sm:text-base flex-1 sm:flex-none"
              >
                <Download className="w-4 h-4 sm:w-5 sm:h-5 flex-shrink-0" />
                <span className="whitespace-nowrap">Sample</span>
              </motion.button>
              <motion.button
                whileHover={{ scale: 1.05 }}
                whileTap={{ scale: 0.95 }}
                onClick={() => setIsImportModalOpen(true)}
                className="bg-blue-600 text-white px-3 sm:px-4 py-2 sm:py-3 rounded-lg sm:rounded-xl flex items-center justify-center space-x-2 shadow-lg hover:bg-blue-700 transition-colors text-sm sm:text-base flex-1 sm:flex-none"
              >
                <Upload className="w-4 h-4 sm:w-5 sm:h-5 flex-shrink-0" />
                <span className="whitespace-nowrap">Import</span>
              </motion.button>
            </>
          )}
          {canCreate('tasks') && (
            <motion.button
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              onClick={() => setIsModalOpen(true)}
              className="bg-primary-600 text-white px-4 sm:px-6 py-2 sm:py-3 rounded-lg sm:rounded-xl flex items-center justify-center space-x-2 shadow-lg hover:bg-primary-700 transition-colors text-sm sm:text-base w-full sm:w-auto"
            >
              <Plus className="w-4 h-4 sm:w-5 sm:h-5 flex-shrink-0" />
              <span className="whitespace-nowrap">{t('add_task')}</span>
            </motion.button>
          )}
        </div>
      </motion.div>


      {/* Tasks Table */}
      <CustomDataTable
        columns={[
          {
            name: t('reference_photo'),
            width: '120px',
            cell: (row) => {
              const photo = row.reference_photo
              return (
                <div className="flex justify-center w-full group/ref">
                  <div className="relative">
                    {photo ? (
                      <div className="w-12 h-12 rounded-xl overflow-hidden border-2 border-slate-200 shadow-sm transition-all group-hover/ref:border-indigo-400 group-hover/ref:shadow-md cursor-pointer">
                        <img 
                          src={getImageUrl(photo)} 
                          alt="ref" 
                          className="w-full h-full object-cover"
                          onError={(e) => {
                            e.target.onerror = null;
                            e.target.src = 'https://via.placeholder.com/150?text=No+Image';
                          }}
                        />
                        {/* Hover Overlay */}
                        <div className="absolute inset-0 bg-black/40 opacity-0 group-hover/ref:opacity-100 transition-opacity flex items-center justify-center">
                          <ImageIcon className="w-4 h-4 text-white" />
                        </div>
                      </div>
                    ) : (
                      <div className="w-12 h-12 rounded-xl bg-slate-50 flex items-center justify-center border border-dashed border-slate-300">
                        <ImageIcon className="w-5 h-5 text-slate-300" />
                      </div>
                    )}

                    {/* Floating Preview Card */}
                    {photo && (
                      <div className="absolute bottom-full left-1/2 -translate-x-1/2 mb-3 z-[100] opacity-0 group-hover/ref:opacity-100 transition-all duration-300 pointer-events-none scale-90 group-hover/ref:scale-100">
                        <div className="bg-white p-2 rounded-2xl shadow-2xl border border-slate-200 w-44 h-44 overflow-hidden ring-4 ring-white">
                          <img 
                            src={getImageUrl(photo)} 
                            className="w-full h-full object-cover rounded-lg" 
                            alt="preview" 
                            onError={(e) => {
                              e.target.onerror = null;
                              e.target.src = 'https://via.placeholder.com/150?text=No+Image';
                            }}
                          />
                        </div>
                        <div className="text-[10px] text-center mt-2 font-bold text-slate-500 uppercase tracking-widest bg-white/80 backdrop-blur-sm py-1 rounded-full shadow-sm border border-slate-100">
                          {t('reference_photo')}
                        </div>
                      </div>
                    )}
                  </div>
                </div>
              )
            }
          },
          {
            name: t('category'),
            selector: (row) => row.category_name || 'Unknown',
            sortable: true,
            minWidth: '220px',
            cell: (row) => (
              <span className="inline-block px-3 py-1 bg-primary-100 text-primary-700 rounded-lg text-xs font-bold whitespace-nowrap overflow-hidden text-ellipsis">
                {row.category_name || 'Unknown'}
              </span>
            )
          },
          {
            name: t('subcategory'),
            selector: (row) => row.subcategory_name || 'Unknown',
            sortable: true,
            cell: (row) => <span className="text-sm text-gray-800">{row.subcategory_name || 'Unknown'}</span>
          },
          {
            name: t('job_role'),
            selector: (row) => jobRoles.find(r => r.id === row.job_role_id)?.name || '',
            sortable: true,
            cell: (row) => {
              const role = jobRoles.find(r => r.id === row.job_role_id)
              return role
                ? <span className="inline-block px-2 py-1 bg-purple-100 text-purple-700 rounded-lg text-xs font-bold whitespace-nowrap">{role.name}</span>
                : <span className="text-xs text-gray-400">{t('no_job_role')}</span>
            }
          },
          {
            name: t('level_label'),
            selector: (row) => row.level || '0',
            sortable: true,
            minWidth: '220px',
            cell: (row) => {
              const levelStr = String(row.level || '')
              const levels = levelStr.split(',').filter(l => l.trim())
              const isEditing = quickLevelEditingId === row.id

              return (
                <div className="relative py-2 w-full pr-4" ref={isEditing ? quickLevelRef : null}>
                  {!isEditing ? (
                    <div
                      className="group/level flex flex-wrap gap-1 cursor-pointer hover:bg-slate-50 p-1.5 rounded-lg transition-all border border-transparent hover:border-slate-200"
                      onClick={() => {
                        if (!canEdit('tasks')) return
                        setQuickLevelEditingId(row.id)
                        setQuickLevelData(levels)
                      }}
                    >
                      {levels.map(l => (
                        <span key={l} className="inline-block px-2 py-0.5 bg-indigo-50 text-indigo-700 rounded-md text-[11px] font-bold border border-indigo-100 shadow-sm group-hover/level:bg-indigo-100 transition-colors">
                          L{l}
                        </span>
                      ))}
                      {levels.length === 0 && <span className="text-gray-400 text-[11px]">L0</span>}
                      {canEdit('tasks') && (
                        <div className="opacity-0 group-hover/level:opacity-100 ml-1 flex items-center text-indigo-400">
                          <Edit className="w-3 h-3" />
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="absolute left-0 top-1/2 -translate-y-1/2 z-[200] bg-white border border-slate-200 rounded-xl shadow-2xl p-2 w-48 flex flex-col gap-2 ring-4 ring-indigo-50/50">
                      <div className="flex flex-wrap gap-1.5">
                        {levelNumbersForRole(row.job_role_id).map(l => {
                          const lStr = String(l)
                          const isSelected = quickLevelData.includes(lStr)
                          return (
                            <button
                              key={l}
                              onClick={() => {
                                const newData = isSelected
                                  ? (quickLevelData.length > 1 ? quickLevelData.filter(x => x !== lStr) : quickLevelData)
                                  : [...quickLevelData, lStr].sort((a, b) => a - b)
                                setQuickLevelData(newData)
                              }}
                              className={`w-8 h-8 rounded-lg text-[11px] font-bold transition-all border-2 ${isSelected ? 'bg-indigo-600 border-indigo-600 text-white shadow-md' : 'bg-white border-slate-200 text-slate-500 hover:border-indigo-200'}`}
                            >
                              L{l}
                            </button>
                          )
                        })}
                      </div>
                      <div className="flex gap-1 border-t border-slate-100 pt-2">
                        <button
                          onClick={async () => {
                            try {
                              const res = await taskService.updateLevel(row.id, quickLevelData.join(','))
                              toast.success(t('success_updated'))
                              setQuickLevelEditingId(null)
                              // Optimistic update
                              setTasks(prev => prev.map(t => t.id === row.id ? { ...t, level: quickLevelData.join(',') } : t))
                            } catch (err) {
                              toast.error(err.response?.data?.error || 'Update failed')
                            }
                          }}
                          className="flex-1 py-1.5 bg-indigo-600 text-white rounded-lg text-[10px] font-bold hover:bg-indigo-700 transition-colors shadow-sm"
                        >
                          {t('save') || 'Save'}
                        </button>
                        <button
                          onClick={() => setQuickLevelEditingId(null)}
                          className="px-2 py-1.5 bg-slate-100 text-slate-600 rounded-lg text-[10px] font-bold hover:bg-slate-200 transition-colors"
                        >
                          <X className="w-3 h-3" />
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )
            }
          },
          {
            name: t('points'),
            selector: (row) => row.points || 0,
            sortable: true,
            minWidth: '100px',
            cell: (row) => (
              <div className="flex items-center">
                <span className="text-sm font-bold text-primary-600">{row.points || 0}</span>
              </div>
            )
          },
          {
            name: t('details'),
            selector: (row) => row.task_details || '-',
            sortable: true,
            cell: (row) => <span className="text-sm text-gray-600 line-clamp-1">{row.task_details || '-'}</span>
          },
          {
            name: t('actions'),
            width: '120px',
            cell: (row) => (
              (canEdit('tasks') || canDelete('tasks')) ? (
                <div className="flex items-center justify-end space-x-2">
                  {canEdit('tasks') && (
                    <button
                      onClick={() => handleEdit(row)}
                      className="p-2 text-primary-600 hover:bg-primary-50 rounded-lg transition-colors"
                      title={t('edit')}
                    >
                      <Edit className="w-4 h-4" />
                    </button>
                  )}
                  {canDelete('tasks') && (
                    <button
                      onClick={() => handleDelete(row.id)}
                      disabled={!!deletingTaskIds[row.id]}
                      className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                      title={t('delete')}
                    >
                      {deletingTaskIds[row.id] ? (
                        <div className="w-4 h-4 border-2 border-red-600 border-t-transparent rounded-full animate-spin" />
                      ) : (
                        <Trash2 className="w-4 h-4" />
                      )}
                    </button>
                  )}
                </div>
              ) : (
                <span className="text-gray-400 text-sm">{t('no_actions')}</span>
              )
            ),
            ignoreRowClick: true,
            allowOverflow: true,
            button: true
          }
        ]}
        data={filteredTasks}
        loading={loading}
        pagination
        paginationRowsPerPageOptions={[10, 20, 50, 100]}

        subHeader
        subHeaderComponent={
          <input
            type="text"
            placeholder={t('search_tasks')}
            value={searchTerm}
            onChange={(e) => {
              setSearchTerm(e.target.value)
            }}

            className="w-full lg:w-80 px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
          />
        }
      />

      {/* Modal */}
      <ModalPortal>
        <AnimatePresence>
          {isModalOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/60 flex items-center justify-center z-[1000]"
              onClick={() => {
                setIsModalOpen(false)
                setEditingTask(null)
                setFormData({ categoryId: '', subcategoryId: '', level: ['1'], job_role_id: '', points: '', task_details: '', reference_photo: null })
                setPhotoPreview(null)
              }}
            >
              <motion.div
                initial={{ scale: 0.9, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.9, opacity: 0 }}
                onClick={(e) => e.stopPropagation()}
                className="bg-white rounded-l-2xl p-6 w-full max-w-md mx-4 shadow-2xl max-h-[90vh] overflow-y-auto"
              >
                <h2 className="text-2xl font-bold text-gray-800 mb-6">
                  {editingTask ? t('edit_task') : t('add_task')}
                </h2>
                <form onSubmit={handleSubmit} className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      {t('category')} *
                    </label>
                    <select
                      required
                      value={formData.categoryId}
                      onChange={(e) => {
                        setFormData({ ...formData, categoryId: e.target.value, subcategoryId: '' })
                      }}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    >
                      <option value="">{t('select_category')}</option>
                      {categories.filter(cat => !(cat.is_shop === 1 || cat.is_shop === true)).map(cat => (
                        <option key={cat.id} value={cat.id}>{cat.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      {t('subcategory')} *
                    </label>
                    <select
                      required
                      value={formData.subcategoryId}
                      onChange={(e) => setFormData({ ...formData, subcategoryId: e.target.value })}
                      disabled={!formData.categoryId}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 disabled:bg-gray-100"
                    >
                      <option value="">{t('select_subcategory')}</option>
                      {getFilteredSubcategories().map(sub => (
                        <option key={sub.id} value={sub.id}>{sub.name}</option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      {t('job_role')}
                    </label>
                    <select
                      value={formData.job_role_id}
                      onChange={(e) => {
                        const first = levelNumbersForRole(e.target.value)[0]
                        setFormData({ ...formData, job_role_id: e.target.value, level: first ? [String(first)] : [] })
                      }}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    >
                      <option value="">{t('no_job_role')}</option>
                      {jobRoles.map(role => (
                        <option key={role.id} value={role.id}>{role.name}</option>
                      ))}
                    </select>
                  </div>
                  <div className="relative" ref={dropdownRef}>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      {t('level_label')} *
                    </label>
                    <button
                      type="button"
                      onClick={() => setLevelDropdownOpen(!levelDropdownOpen)}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white flex items-center justify-between shadow-sm hover:border-primary-400 transition-all"
                    >
                      <span className="truncate">
                        {formData.level.length > 0
                          ? [...formData.level].sort((a, b) => a - b).map(l => `L${l}`).join(', ')
                          : t('select_level')}
                      </span>
                      <Plus className={`w-4 h-4 text-gray-400 transition-transform ${levelDropdownOpen ? 'rotate-45' : ''}`} />
                    </button>

                    <AnimatePresence>
                      {levelDropdownOpen && (
                        <motion.div
                          initial={{ opacity: 0, y: -10 }}
                          animate={{ opacity: 1, y: 0 }}
                          exit={{ opacity: 0, y: -10 }}
                          className="absolute z-[1100] mt-2 w-full bg-white border border-gray-200 rounded-xl shadow-xl overflow-hidden py-1"
                        >
                          {levelNumbersForRole(formData.job_role_id).map(level => {
                            const levelStr = level.toString()
                            const isSelected = formData.level.includes(levelStr)
                            return (
                              <button
                                key={level}
                                type="button"
                                onClick={() => {
                                  const newLevels = formData.level.includes(levelStr)
                                    ? (formData.level.length > 1 ? formData.level.filter(l => l !== levelStr) : formData.level)
                                    : [...formData.level, levelStr]
                                  setFormData({ ...formData, level: newLevels })
                                }}
                                className={`w-full px-4 py-2.5 text-left flex items-center justify-between hover:bg-slate-50 transition-colors ${isSelected ? 'bg-primary-50/50' : ''}`}
                              >
                                <div className="flex items-center space-x-3">
                                  <div className={`w-5 h-5 rounded-md border-2 flex items-center justify-center transition-all ${isSelected ? 'bg-primary-600 border-primary-600' : 'border-gray-300'}`}>
                                    {isSelected && <Check className="w-3.5 h-3.5 text-white" />}
                                  </div>
                                  <span className={`text-sm font-semibold ${isSelected ? 'text-primary-700' : 'text-gray-700'}`}>
                                    Level {level}
                                  </span>
                                </div>
                              </button>
                            )
                          })}
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      {t('points')} *
                    </label>
                    <input
                      type="number"
                      required
                      min="0"
                      value={formData.points}
                      onChange={(e) => setFormData({ ...formData, points: e.target.value })}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                      placeholder={t('enter_points')}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      {t('task_details')} *
                    </label>
                    <textarea
                      value={formData.task_details}
                      onChange={(e) => setFormData({ ...formData, task_details: e.target.value })}
                      required
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                      placeholder={t('enter_description')}
                      rows="3"
                    />
                  </div>
                  <div className="bg-gray-50/80 rounded-xl p-4 border border-gray-100 shadow-inner">
                    <label className="block text-sm font-semibold text-gray-700 mb-3">
                      {t('reference_photo')}
                    </label>
                    <div className="flex items-center gap-5">
                      <div className="relative group">
                        {photoPreview ? (
                          <div className="w-24 h-24 rounded-2xl overflow-hidden shadow-lg ring-4 ring-white transition-all group-hover:ring-primary-50">
                            <img src={photoPreview} alt="Preview" className="w-full h-full object-cover" />
                          </div>
                        ) : (
                          <div className="w-24 h-24 rounded-2xl bg-white border-2 border-dashed border-gray-300 flex items-center justify-center text-gray-300 transition-all group-hover:border-primary-300 group-hover:bg-primary-50/30">
                            <ImageIcon className="w-10 h-10" />
                          </div>
                        )}
                        {photoPreview && (
                          <button
                            type="button"
                            onClick={() => {
                              setFormData({ ...formData, reference_photo: null })
                              setPhotoPreview(null)
                            }}
                            className="absolute -top-2 -right-2 p-1.5 bg-red-500 text-white rounded-full shadow-xl hover:bg-red-600 transition-all scale-90 hover:scale-100 border-2 border-white"
                            title={t('remove_photo')}
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      <div className="flex-1">
                        <p className="text-xs text-gray-500 mb-3 font-medium">
                          {t('photo_upload_hint')}
                        </p>
                        <div className="flex flex-col sm:flex-row gap-3">
                          <label className="flex-1 inline-flex items-center justify-center px-4 py-3 bg-primary-600 border border-transparent rounded-xl text-sm font-bold text-white shadow-lg hover:bg-primary-700 cursor-pointer transition-all active:scale-95">
                            <Camera className="w-5 h-5 mr-2" />
                            <span>{photoPreview ? t('change_photo') : t('upload_photo')}</span>
                            <input
                              type="file"
                              className="hidden"
                              accept="image/*"
                              capture="environment"
                              onChange={(e) => {
                                const file = e.target.files?.[0]
                                if (file) {
                                  setFormData({ ...formData, reference_photo: file })
                                  const reader = new FileReader()
                                  reader.onload = () => setPhotoPreview(reader.result)
                                  reader.readAsDataURL(file)
                                }
                              }}
                            />
                          </label>
                        </div>
                      </div>
                    </div>
                  </div>
                  <div className="flex space-x-3 pt-4">
                    <button
                      type="button"
                      onClick={() => {
                        setIsModalOpen(false)
                        setEditingTask(null)
                        setFormData({ categoryId: '', subcategoryId: '', level: ['1'], job_role_id: '', points: '', task_details: '', reference_photo: null })
                        setPhotoPreview(null)
                      }}
                      className="flex-1 px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
                    >
                      {t('cancel')}
                    </button>
                    <button
                      type="submit"
                      className="flex-1 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors"
                    >
                      {editingTask ? t('update') : t('create')}
                    </button>
                  </div>
                </form>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Import Modal */}
        <AnimatePresence>
          {isImportModalOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black/60 flex items-center justify-center z-[1000]"
              onClick={() => {
                setIsImportModalOpen(false)
                if (fileInputRef.current) {
                  fileInputRef.current.value = ''
                }
              }}
            >
              <motion.div
                initial={{ scale: 0.9, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.9, opacity: 0 }}
                onClick={(e) => e.stopPropagation()}
                className="bg-white rounded-2xl p-6 w-full max-w-md mx-4 shadow-2xl"
              >
                <h2 className="text-2xl font-bold text-gray-800 mb-4">Import Tasks from CSV</h2>

                <div className="space-y-4 mb-6">
                  <div className="bg-blue-50 border border-blue-200 rounded-lg p-4">
                    <h3 className="font-semibold text-blue-900 mb-2">CSV Format:</h3>
                    <p className="text-sm text-blue-800 mb-2">Your CSV file should have the following columns:</p>
                    <ul className="text-xs text-blue-700 list-disc list-inside space-y-1">
                      <li><strong>category_id</strong> - ID of the category</li>
                      <li><strong>subcategory_id</strong> - ID of the subcategory</li>
                      <li><strong>job_role</strong> - Optional: job role name or ID from Roles &amp; Levels (empty = no role)</li>
                      <li><strong>level</strong> - Task level, e.g. 1 or 1,2 (must exist in the job role; 1-6 when no role)</li>
                      <li><strong>points</strong> - Poids for the task</li>
                      <li><strong>task_details</strong> - Task description</li>
                    </ul>
                  </div>

                  <div className="border-2 border-dashed border-gray-300 rounded-lg p-6 text-center hover:border-primary-500 transition-colors">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".csv"
                      onChange={handleFileSelect}
                      className="hidden"
                      id="csv-upload"
                      disabled={importing}
                    />
                    <label
                      htmlFor="csv-upload"
                      className={`cursor-pointer flex flex-col items-center space-y-2 ${importing ? 'opacity-50 cursor-not-allowed' : ''}`}
                    >
                      <Upload className="w-8 h-8 text-gray-400" />
                      <span className="text-sm font-medium text-gray-700">
                        {importing ? 'Importing...' : 'Click to select CSV file'}
                      </span>
                      <span className="text-xs text-gray-500">or drag and drop</span>
                    </label>
                  </div>
                </div>

                <div className="flex space-x-3 pt-4">
                  <button
                    type="button"
                    onClick={() => {
                      setIsImportModalOpen(false)
                      if (fileInputRef.current) {
                        fileInputRef.current.value = ''
                      }
                    }}
                    disabled={importing}
                    className="flex-1 px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    onClick={handleDownloadSample}
                    disabled={importing}
                    className="flex-1 px-4 py-2 bg-green-600 text-white rounded-lg hover:bg-green-700 transition-colors disabled:opacity-50 flex items-center justify-center space-x-2"
                  >
                    <Download className="w-4 h-4" />
                    <span>Download Sample</span>
                  </button>
                </div>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>
      </ModalPortal>
    </div>
  )
}

export default TaskManagement
