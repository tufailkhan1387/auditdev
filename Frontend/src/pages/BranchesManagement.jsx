import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Plus, Edit, Trash2, Search, Building2, Eye, TrendingUp, Users, ClipboardList } from 'lucide-react'
import toast from 'react-hot-toast'
import { branchService } from '../services/apiService'
import { useI18n } from '../i18n.jsx'
import ModalPortal from '../components/ModalPortal'

const BranchesManagement = () => {
  const { t } = useI18n()
  const currentUserRaw = typeof window !== 'undefined' ? localStorage.getItem('user') : null
  let roleName = ''
  let roleId = null
  try {
    if (currentUserRaw) {
      const parsed = JSON.parse(currentUserRaw)
      roleName = (parsed.role || parsed.role_name || parsed.roleName || '').trim().toLowerCase()
      roleId = parsed.role_id ?? parsed.roleId ?? null
    }
  } catch { /* ignore */ }
  const isSuperAdmin = roleId === 1 || roleName === 'super admin' || roleName === 'superadmin'
  const [branches, setBranches] = useState([])
  const [selectedBranch, setSelectedBranch] = useState(null)
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [isViewModalOpen, setIsViewModalOpen] = useState(false)
  const [editingBranch, setEditingBranch] = useState(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [loading, setLoading] = useState(true)
  const [formData, setFormData] = useState({
    name: '',
    address: '',
    phone: '',
    email: '',
    password: '',
    confirmPassword: ''
  })

  useEffect(() => {
    fetchBranches()
  }, [])

  const fetchBranches = async () => {
    try {
      setLoading(true)
      const response = await branchService.getAll()
      if (response.data) {
        setBranches(response.data)
      }
    } catch (error) {
      console.error('Error fetching branches:', error)
      toast.error(t('failed_to_fetch_branches'))
    } finally {
      setLoading(false)
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    
    try {
      if (formData.password && formData.password.length > 0) {
        if (formData.password.length < 6) {
          toast.error('Password must be at least 6 characters')
          return
        }
        if (formData.password !== formData.confirmPassword) {
          toast.error(t('passwords_no_match'))
          return
        }
      }
      const payload = {
        name: formData.name,
        address: formData.address,
        phone: formData.phone,
        email: formData.email,
        ...(formData.password ? { password: formData.password } : {})
      }
      if (editingBranch) {
        await branchService.update(editingBranch.id, payload)
        toast.success('Branch updated successfully')
      } else {
        await branchService.create(payload)
        toast.success('Branch created successfully')
      }
      await fetchBranches()
      setIsModalOpen(false)
      setEditingBranch(null)
      setFormData({ name: '', address: '', phone: '', email: '', password: '', confirmPassword: '' })
    } catch (error) {
      console.error('Error saving branch:', error)
      toast.error(error.response?.data?.error || t('failed_to_save_branch'))
    }
  }

  const handleEdit = (branch) => {
    setEditingBranch(branch)
    setFormData({
      name: branch.name,
      address: branch.address || '',
      phone: branch.phone || '',
      email: branch.email || '',
      password: '',
      confirmPassword: ''
    })
    setIsModalOpen(true)
  }

  const handleDelete = async (id) => {
    if (window.confirm('Are you sure you want to delete this branch?')) {
      try {
        await branchService.delete(id)
        toast.success(t('branch_deleted'))
        await fetchBranches()
      } catch (error) {
        console.error('Error deleting branch:', error)
        toast.error('Failed to delete branch')
      }
    }
  }

  const handleViewProgress = (branch) => {
    setSelectedBranch(branch)
    setIsViewModalOpen(true)
  }

  const filteredBranches = branches.filter(branch =>
    (branch.name || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (branch.address || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (branch.email || '').toLowerCase().includes(searchTerm.toLowerCase())
  )

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-500">{t('loading_branches')}</div>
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
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800">Branches Management</h1>
          <p className="text-sm sm:text-base text-gray-600 mt-1">Manage branches and view their progress</p>
        </div>
        <motion.button
          whileHover={{ scale: 1.05 }}
          whileTap={{ scale: 0.95 }}
          onClick={() => setIsModalOpen(true)}
          className="bg-primary-600 text-white px-4 py-2 sm:px-6 sm:py-3 text-sm sm:text-base rounded-xl flex items-center space-x-2 shadow-lg hover:bg-primary-700 transition-colors self-start"
        >
          <Plus className="w-5 h-5 flex-shrink-0" />
          <span className="whitespace-nowrap">{t('add_branch')}</span>
        </motion.button>
      </motion.div>

      {/* Search */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
        <input
          type="text"
          placeholder="Search branches..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="w-full pl-10 pr-4 py-3 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
        />
      </div>

      {/* Branches Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        <AnimatePresence>
          {filteredBranches.map((branch, index) => (
            <motion.div
              key={branch.id}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ delay: index * 0.1 }}
              className="bg-white rounded-2xl shadow-lg p-6 hover:shadow-xl transition-shadow"
            >
              <div className="flex items-start justify-between mb-4">
                <div className="flex items-center space-x-3">
                  <div className="w-12 h-12 bg-gradient-to-br from-primary-500 to-secondary-500 rounded-xl flex items-center justify-center">
                    <Building2 className="w-6 h-6 text-white" />
                  </div>
                  <div>
                    <h3 className="text-xl font-bold text-gray-800">{branch.name}</h3>
                    <p className="text-sm text-gray-600">{branch.address || t('no_address')}</p>
                  </div>
                </div>
              </div>

              <div className="space-y-3 mb-4">
                <div className="flex items-center text-gray-600 text-sm">
                  <span className="w-20">Phone:</span>
                  <span className="font-medium">{branch.phone || 'N/A'}</span>
                </div>
                <div className="flex items-center text-gray-600 text-sm">
                  <span className="w-20">Email:</span>
                  <span className="font-medium">{branch.email || 'N/A'}</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3 mb-4 p-4 bg-gray-50 rounded-xl">
                <div className="text-center">
                  <Users className="w-5 h-5 text-primary-600 mx-auto mb-1" />
                  <p className="text-2xl font-bold text-gray-800">{branch.staff_count || 0}</p>
                  <p className="text-xs text-gray-600">{t('staff')}</p>
                </div>
                <div className="text-center">
                  <ClipboardList className="w-5 h-5 text-purple-600 mx-auto mb-1" />
                  <p className="text-2xl font-bold text-gray-800">{branch.tasks_count || 0}</p>
                  <p className="text-xs text-gray-600">{t('tasks')}</p>
                </div>
                <div className="text-center">
                  <TrendingUp className="w-5 h-5 text-green-600 mx-auto mb-1" />
                  <p className="text-2xl font-bold text-gray-800">{branch.completed_audits || 0}</p>
                  <p className="text-xs text-gray-600">{t('auditing')}</p>
                </div>
                <div className="text-center">
                  <span className="text-2xl font-bold text-primary-600">{(branch.total_points || 0).toLocaleString()}</span>
                  <p className="text-xs text-gray-600">{t('points')}</p>
                </div>
              </div>

              <div className="flex space-x-2 pt-4 border-t border-gray-200">
                <button
                  onClick={() => handleViewProgress(branch)}
                  className="flex-1 bg-primary-50 text-primary-600 px-4 py-2 rounded-lg hover:bg-primary-100 transition-colors flex items-center justify-center space-x-2"
                >
                  <Eye className="w-4 h-4" />
                  <span>{t('view_progress')}</span>
                </button>
                <button
                  onClick={() => handleEdit(branch)}
                  className="px-4 py-2 bg-yellow-50 text-yellow-600 rounded-lg hover:bg-yellow-100 transition-colors"
                >
                  <Edit className="w-4 h-4" />
                </button>
                {isSuperAdmin && (
                  <button
                    onClick={() => handleDelete(branch.id)}
                    className="px-4 py-2 bg-red-50 text-red-600 rounded-lg hover:bg-red-100 transition-colors"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            </motion.div>
          ))}
        </AnimatePresence>
      </div>

      {filteredBranches.length === 0 && !loading && (
        <div className="text-center py-12 text-gray-500 bg-white rounded-2xl">
          {t('no_branches_found')}
        </div>
      )}

      {/* Branch Modal */}
      <ModalPortal>
      <AnimatePresence>
        {isModalOpen && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
            onClick={() => {
              setIsModalOpen(false)
              setEditingBranch(null)
              setFormData({ name: '', address: '', phone: '', email: '', password: '', confirmPassword: '' })
            }}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-l-2xl p-6 w-full max-w-md mx-4 shadow-2xl max-h-[92vh] overflow-y-auto"
            >
              <h2 className="text-2xl font-bold text-gray-800 mb-6">
                {editingBranch ? t('edit_branch') : t('add_new_branch')}
              </h2>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('branch_name')} *
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder={t('enter_branch_name')}
                  />
                </div>
                {/* Email */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('email')} *
                  </label>
                  <input
                    type="email"
                    name="branch_user_email"
                    id="branch_user_email"
                    required
                    autoComplete="off"
                    value={formData.email}
                    onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder={t('enter_branch_email')}
                  />
                </div>
                {/* Phone */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('phone')} *
                  </label>
                  <input
                    type="tel"
                    required
                    value={formData.phone}
                    onChange={(e) => setFormData({ ...formData, phone: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder={t('enter_phone_number')}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('branch_password_label')} {editingBranch ? `(${t('password_leave_blank')})` : `(${t('password_optional')})`}
                  </label>
                  <input
                    type="password"
                    name="branch_user_password"
                    id="branch_user_password"
                    autoComplete="new-password"
                    value={formData.password}
                    onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder={editingBranch ? t('leave_blank_password_hint') : t('set_password_hint')}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('confirm_password')}
                  </label>
                  <input
                    type="password"
                    value={formData.confirmPassword}
                    onChange={(e) => setFormData({ ...formData, confirmPassword: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder={t('re_enter_password')}
                  />
                </div>
                {/* Address */}
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('address')} *
                  </label>
                  <textarea
                    required
                    value={formData.address}
                    onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder={t('enter_branch_address')}
                    rows="3"
                  />
                </div>
                <div className="flex space-x-3 pt-4">
                  <button
                    type="button"
                    onClick={() => {
                      setIsModalOpen(false)
                      setEditingBranch(null)
                      setFormData({ name: '', address: '', phone: '', email: '', password: '', confirmPassword: '' })
                    }}
                    className="flex-1 px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
                  >
                    {t('cancel')}
                  </button>
                  <button
                    type="submit"
                    className="flex-1 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors"
                  >
                    {editingBranch ? t('update') : t('create')}
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* View Progress Modal */}
      <AnimatePresence>
        {isViewModalOpen && selectedBranch && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
            onClick={() => {
              setIsViewModalOpen(false)
              setSelectedBranch(null)
            }}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-l-2xl p-6 w-full max-w-2xl shadow-2xl max-h-[90vh] overflow-y-auto"
            >
              <div className="flex items-center justify-between mb-6">
                <h2 className="text-2xl font-bold text-gray-800">
                  {selectedBranch.name} - {t('progress_overview')}
                </h2>
                <button
                  onClick={() => {
                    setIsViewModalOpen(false)
                    setSelectedBranch(null)
                  }}
                  className="text-gray-500 hover:text-gray-700"
                >
                  ✕
                </button>
              </div>

              <div className="grid grid-cols-2 gap-4 mb-6">
                <div className="bg-primary-50 p-4 rounded-xl">
                  <p className="text-sm text-primary-600 mb-1">{t('total_staff')}</p>
                  <p className="text-3xl font-bold text-primary-700">{selectedBranch.staff_count || 0}</p>
                </div>
                <div className="bg-purple-50 p-4 rounded-xl">
                  <p className="text-sm text-purple-600 mb-1">{t('total_tasks')}</p>
                  <p className="text-3xl font-bold text-purple-700">{selectedBranch.tasks_count || 0}</p>
                </div>
                <div className="bg-green-50 p-4 rounded-xl">
                  <p className="text-sm text-green-600 mb-1">{t('completed_audits')}</p>
                  <p className="text-3xl font-bold text-green-700">{selectedBranch.completed_audits || 0}</p>
                </div>
                <div className="bg-yellow-50 p-4 rounded-xl">
                  <p className="text-sm text-yellow-600 mb-1">{t('total_points')}</p>
                  <p className="text-3xl font-bold text-yellow-700">{(selectedBranch.total_points || 0).toLocaleString()}</p>
                </div>
              </div>

              <div className="text-sm text-gray-600">
                <p className="mb-2"><strong>{t('address')}:</strong> {selectedBranch.address || t('n_a')}</p>
                <p className="mb-2"><strong>{t('phone')}:</strong> {selectedBranch.phone || t('n_a')}</p>
                <p><strong>{t('email')}:</strong> {selectedBranch.email || t('n_a')}</p>
              </div>

              <div className="mt-6 pt-6 border-t border-gray-200">
                <p className="text-sm text-gray-600">
                  {t('categories_synced_description')}
                </p>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      </ModalPortal>
    </div>
  )
}

export default BranchesManagement
