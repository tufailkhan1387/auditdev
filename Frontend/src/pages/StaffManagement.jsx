import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Plus, Edit, Trash2, Search, Phone, Mail, MapPin, Calendar, TrendingUp, UserCheck, UserX } from 'lucide-react'
import toast from 'react-hot-toast'
import { staffService, shopService, jobRolesService } from '../services/apiService'
import { getApiErrorMessage } from '../services/api'
import { useI18n } from '../i18n.jsx'
import { usePermissions } from '../hooks/usePermissions'
import ModalPortal from '../components/ModalPortal'

const StaffManagement = () => {
  const { t } = useI18n()
  const { canView, canCreate, canEdit, canDelete } = usePermissions()
  const [staff, setStaff] = useState([])
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [editingStaff, setEditingStaff] = useState(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [loading, setLoading] = useState(true)
  const [shops, setShops] = useState([])
  const [jobRoles, setJobRoles] = useState([])
  const [isShopDropdownOpen, setIsShopDropdownOpen] = useState(false)
  const [togglingActiveId, setTogglingActiveId] = useState(null)
  const [formData, setFormData] = useState({
    name: '',
    designation: '',
    phone: '',
    user_email: '',
    user_password: '',
    address: '',
    joiningDate: '',
    report_start_date: '',
    report_end_date: '',
    currentLevel: '1',
    job_role_id: '',
    shop_ids: []
  })

  useEffect(() => {
    const initData = async () => {
      await fetchStaff()
      await fetchShops()
      await fetchJobRoles()
    }
    initData()
  }, [])

  const fetchShops = async () => {
    try {
      const response = await shopService.getAll()
      if (response?.data) setShops(Array.isArray(response.data) ? response.data : [])
    } catch (error) {
      console.error('Error fetching shops:', error)
    }
  }

  const fetchJobRoles = async () => {
    try {
      const response = await jobRolesService.getAll()
      setJobRoles(Array.isArray(response?.data) ? response.data : [])
    } catch (error) {
      console.error('Error fetching job roles:', error)
    }
  }

  const levelsForRole = (roleId) => {
    const role = jobRoles.find((r) => String(r.id) === String(roleId))
    return role ? [...role.levels].sort((a, b) => a.level_number - b.level_number) : []
  }

  const fetchStaff = async () => {
    try {
      setLoading(true)
      const response = await staffService.getAll()
      if (response.data) {
        setStaff(response.data)
      }
    } catch (error) {
      console.error('Error fetching staff:', error)
      toast.error(getApiErrorMessage(error, `${t('failed_to_fetch')} ${t('staff').toLowerCase()}`))
    } finally {
      setLoading(false)
    }
  }

  const handleSubmit = async (e) => {
    e.preventDefault()

    if (!formData.joiningDate || !String(formData.joiningDate).trim()) {
      toast.error(t('joiningDateRequired'))
      return
    }

    try {
      const data = {
        name: formData.name,
        designation: formData.designation,
        phone: formData.phone,
        email: formData.user_email,
        password: formData.user_password || undefined,
        address: formData.address || null,
        joiningDate: String(formData.joiningDate).trim(),
        report_start_date: formData.report_start_date || null,
        report_end_date: formData.report_end_date || null,
        currentLevel: parseInt(formData.currentLevel, 10),
        job_role_id: formData.job_role_id ? parseInt(formData.job_role_id, 10) : null,
        shop_ids: formData.shop_ids
      }

      if (editingStaff) {
        await staffService.update(editingStaff.id, data)
        toast.success(`${t('staff_member')} ${t('success_updated')}`)
      } else {
        await staffService.create(data)
        toast.success(`${t('staff_member')} ${t('success_created')}`)
      }
      await fetchStaff()
      setIsModalOpen(false)
      setEditingStaff(null)
      setIsShopDropdownOpen(false)
      setFormData({
        name: '',
        designation: '',
        phone: '',
        user_email: '',
        user_password: '',
        address: '',
        joiningDate: '',
        report_start_date: '',
        report_end_date: '',
        currentLevel: '1',
        job_role_id: '',
        shop_ids: []
      })
    } catch (error) {
      console.error('Error saving staff:', error)
      toast.error(error.response?.data?.error || `${t('failed_to_save')} ${t('staff_member').toLowerCase()}`)
    }
  }

  const handleEdit = (staffMember) => {
    setEditingStaff(staffMember)
    setFormData({
      name: staffMember.name,
      designation: staffMember.designation,
      phone: staffMember.phone,
      user_email: staffMember.user_email || '',
      user_password: '',
      address: staffMember.address || '',
      joiningDate: staffMember.joining_date
        ? String(staffMember.joining_date).slice(0, 10)
        : '',
      report_start_date: staffMember.report_start_date || '',
      report_end_date: staffMember.report_end_date || '',
      currentLevel: (staffMember.current_level || 1).toString(),
      job_role_id: staffMember.job_role_id ? String(staffMember.job_role_id) : '',
      shop_ids: staffMember.shop_ids || []
    })
    setIsShopDropdownOpen(false)
    setIsModalOpen(true)
  }

  const isStaffActive = (staffMember) => {
    if (staffMember.is_active === undefined || staffMember.is_active === null) return true
    return Number(staffMember.is_active) === 1 || staffMember.is_active === true
  }

  const handleToggleActive = async (staffMember) => {
    const nextActive = !isStaffActive(staffMember)
    const confirmMessage = nextActive
      ? `${t('confirm_activate_staff')} ${staffMember.name}?`
      : `${t('confirm_deactivate_staff')} ${staffMember.name}?`
    if (!window.confirm(confirmMessage)) return

    try {
      setTogglingActiveId(staffMember.id)
      const response = await staffService.updateActiveStatus(staffMember.id, nextActive)
      const savedActive = Number(response?.data?.is_active ?? (nextActive ? 1 : 0)) === 1
      setStaff((prev) =>
        prev.map((s) => (s.id === staffMember.id ? { ...s, is_active: savedActive ? 1 : 0 } : s))
      )
      toast.success(savedActive ? t('staff_activated') : t('staff_deactivated'))
    } catch (error) {
      console.error('Error updating staff active status:', error)
      toast.error(error.response?.data?.error || t('failed_to_update_staff_status'))
    } finally {
      setTogglingActiveId(null)
    }
  }

  const handleDelete = async (id) => {
    if (window.confirm(`${t('confirm_delete')} ${t('staff_member').toLowerCase()}?`)) {
      try {
        await staffService.delete(id)
        toast.success(`${t('staff_member')} ${t('success_deleted')}`)
        await fetchStaff()
      } catch (error) {
        console.error('Error deleting staff:', error)
        toast.error(`${t('failed_to_delete')} ${t('staff_member').toLowerCase()}`)
      }
    }
  }

  const filteredStaff = staff.filter((s) => {
    const q = searchTerm.toLowerCase()
    return (
      (s.name || '').toLowerCase().includes(q) ||
      (s.designation || '').toLowerCase().includes(q) ||
      (s.phone || '').includes(searchTerm) ||
      (s.user_email || '').toLowerCase().includes(q)
    )
  })

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-500">{t('loading')} {t('staff').toLowerCase()}...</div>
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
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800">Staff Management</h1>
          <p className="text-sm sm:text-base text-gray-600 mt-1">Manage your staff members</p>
        </div>
        {canCreate('staff') && (
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => {
              setEditingStaff(null);
              setFormData({
                name: '',
                designation: '',
                phone: '',
                user_email: '',
                user_password: '',
                address: '',
                joiningDate: '',
                report_start_date: '',
                report_end_date: '',
                currentLevel: '1',
                job_role_id: '',
                shop_ids: []
              });
              setIsShopDropdownOpen(false);
              setIsModalOpen(true);
            }}
            className="bg-primary-600 text-white px-4 sm:px-6 py-2 sm:py-3 rounded-lg sm:rounded-xl flex items-center justify-center space-x-2 shadow-lg hover:bg-primary-700 transition-colors text-sm sm:text-base w-full sm:w-auto"
          >
            <Plus className="w-5 h-5 flex-shrink-0" />
            <span>{t('addStaff')}</span>
          </motion.button>
        )}
      </motion.div>


      {/* Search */}
      <div className="relative">
        <Search className="absolute left-3 top-1/2 transform -translate-y-1/2 text-gray-400 w-5 h-5" />
        <input
          type="text"
          placeholder={t('search_placeholder')}
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="w-full pl-10 pr-4 py-3 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
        />
      </div>

      {/* Staff Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
        <AnimatePresence>
          {filteredStaff.map((staffMember, index) => {
            const active = isStaffActive(staffMember)
            return (
            <motion.div
              key={staffMember.id}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9 }}
              transition={{ delay: index * 0.1 }}
              className={`bg-white rounded-2xl shadow-lg p-6 hover:shadow-xl transition-shadow ${!active ? 'opacity-75 border border-red-100' : ''}`}
            >
              <div className="flex items-start justify-between mb-4">
                <div className="flex-1">
                  <div className={`w-16 h-16 rounded-full flex items-center justify-center text-white text-2xl font-bold mb-3 ${active ? 'bg-gradient-to-br from-primary-500 to-secondary-500' : 'bg-gray-400'}`}>
                    {staffMember.name.charAt(0)}
                  </div>
                  <h3 className="text-xl font-bold text-gray-800">{staffMember.name}</h3>
                  <p className="text-primary-600 font-medium mt-1">{staffMember.designation}</p>
                  <div className="flex items-center flex-wrap gap-2 mt-2">
                    {staffMember.job_role_id && (
                      <span className="px-2 py-1 bg-purple-100 text-purple-700 rounded text-xs font-medium whitespace-nowrap">
                        {jobRoles.find(r => r.id === staffMember.job_role_id)?.name || t('job_role')}
                      </span>
                    )}
                    <span className="px-2 py-1 bg-blue-100 text-blue-700 rounded text-xs font-medium whitespace-nowrap">
                      L{staffMember.current_level || 1}
                    </span>
                    <span className={`px-2 py-1 rounded text-xs font-medium whitespace-nowrap ${active ? 'bg-green-100 text-green-700' : 'bg-red-100 text-red-700'}`}>
                      {active ? t('active') : t('inactive')}
                    </span>
                  </div>
                  {staffMember.shop_ids && staffMember.shop_ids.length > 0 && (
                    <div className="flex flex-wrap gap-1 mt-3">
                      {staffMember.shop_ids.map(sid => {
                        const shop = shops.find(s => s.id === sid);
                        return shop ? (
                          <span key={sid} className="px-2 py-0.5 bg-indigo-50 text-indigo-600 border border-indigo-100 rounded text-[10px] font-bold">
                            {shop.name}
                          </span>
                        ) : null;
                      })}
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-2 mb-4">
                <div className="flex items-center text-gray-600">
                  <Phone className="w-4 h-4 mr-2" />
                  <span className="text-sm">{staffMember.phone}</span>
                </div>
                {staffMember.address && (
                  <div className="flex items-center text-gray-600">
                    <MapPin className="w-4 h-4 mr-2" />
                    <span className="text-sm">{staffMember.address}</span>
                  </div>
                )}
                {staffMember.joining_date && (
                  <div className="flex items-center text-gray-600">
                    <Calendar className="w-4 h-4 mr-2" />
                    <span className="text-sm">{t('joiningDate')}: {new Date(staffMember.joining_date).toLocaleDateString()}</span>
                  </div>
                )}
                {staffMember.user_email && (
                  <div className="flex items-center text-gray-600">
                    <Mail className="w-4 h-4 mr-2" />
                    <span className="text-sm">{staffMember.user_email}</span>
                  </div>
                )}
                {staffMember.total_points !== undefined && (
                  <div className="flex items-center text-gray-600">
                    <TrendingUp className="w-4 h-4 mr-2" />
                    <span className="text-sm">{t('points')}: {staffMember.total_points || 0}</span>
                  </div>
                )}
              </div>

              {(canEdit('staff') || canDelete('staff')) && (
                <div className="flex flex-col gap-2 pt-4 border-t border-gray-200">
                  {canEdit('staff') && (
                    <button
                      type="button"
                      onClick={() => handleToggleActive(staffMember)}
                      disabled={togglingActiveId === staffMember.id}
                      className={`w-full px-4 py-2 rounded-lg transition-colors flex items-center justify-center space-x-2 disabled:opacity-50 ${
                        active
                          ? 'bg-amber-50 text-amber-700 hover:bg-amber-100'
                          : 'bg-green-50 text-green-700 hover:bg-green-100'
                      }`}
                    >
                      {active ? <UserX className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
                      <span>{togglingActiveId === staffMember.id ? t('loading') : active ? t('deactivate') : t('activate')}</span>
                    </button>
                  )}
                  <div className="flex space-x-2">
                    {canEdit('staff') && (
                      <button
                        onClick={() => handleEdit(staffMember)}
                        className="flex-1 bg-primary-50 text-primary-600 px-4 py-2 rounded-lg hover:bg-primary-100 transition-colors flex items-center justify-center space-x-2"
                      >
                        <Edit className="w-4 h-4" />
                        <span>{t('edit')}</span>
                      </button>
                    )}
                    {canDelete('staff') && (
                      <button
                        onClick={() => handleDelete(staffMember.id)}
                        className="flex-1 bg-red-50 text-red-600 px-4 py-2 rounded-lg hover:bg-red-100 transition-colors flex items-center justify-center space-x-2"
                      >
                        <Trash2 className="w-4 h-4" />
                        <span>{t('delete')}</span>
                      </button>
                    )}
                  </div>
                </div>
              )}
            </motion.div>
          )})}
        </AnimatePresence>
      </div>

      {filteredStaff.length === 0 && !loading && (
        <div className="text-center py-12 text-gray-500 bg-white rounded-2xl">
          {t('no_staff_found')}
        </div>
      )}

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
              setEditingStaff(null)
              setFormData({
                name: '',
                designation: '',
                phone: '',
                user_email: '',
                user_password: '',
                address: '',
                joiningDate: '',
                report_start_date: '',
                report_end_date: '',
                currentLevel: '1',
                job_role_id: '',
                shop_ids: []
              })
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
                {editingStaff ? t('editStaff') : t('addStaff')}
              </h2>
              <form onSubmit={handleSubmit} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('name')} *
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.name}
                    onChange={(e) => setFormData({ ...formData, name: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder={t('enter_name')}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('designation')} *
                  </label>
                  <input
                    type="text"
                    required
                    value={formData.designation}
                    onChange={(e) => setFormData({ ...formData, designation: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder={t('designation')}
                  />
                </div>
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
                    placeholder={t('phone')}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('email')} *
                  </label>
                  <input
                    type="email"
                    name="staff_user_email"
                    id="staff_user_email"
                    required
                    autoComplete="off"
                    value={formData.user_email}
                    onChange={(e) => setFormData({ ...formData, user_email: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder={t('enter_email')}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('password')} {editingStaff ? `(${t('optional')})` : '*'}
                  </label>
                  <input
                    type="password"
                    name="staff_user_password"
                    id="staff_user_password"
                    required={!editingStaff}
                    autoComplete="new-password"
                    value={formData.user_password}
                    onChange={(e) => setFormData({ ...formData, user_password: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder={editingStaff ? 'Leave blank to keep current password' : t('enter_password')}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('address')} ({t('optional')})
                  </label>
                  <textarea
                    value={formData.address}
                    onChange={(e) => setFormData({ ...formData, address: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    placeholder={t('address')}
                    rows="3"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('joiningDate')} *
                  </label>
                  <input
                    type="date"
                    required
                    value={formData.joiningDate}
                    onChange={(e) => setFormData({ ...formData, joiningDate: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('job_role')}
                  </label>
                  <select
                    value={formData.job_role_id}
                    onChange={(e) => {
                      const firstLevel = levelsForRole(e.target.value)[0]
                      setFormData({
                        ...formData,
                        job_role_id: e.target.value,
                        currentLevel: String(firstLevel ? firstLevel.level_number : 1)
                      })
                    }}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                  >
                    <option value="">{t('no_job_role')}</option>
                    {jobRoles.map(role => (
                      <option key={role.id} value={role.id}>{role.name}</option>
                    ))}
                  </select>
                </div>
                <div className="space-y-1">
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    {t('currentLevel')}
                  </label>
                  <select
                    value={formData.currentLevel}
                    onChange={(e) => setFormData({ ...formData, currentLevel: e.target.value })}
                    className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                  >
                    {formData.job_role_id
                      ? levelsForRole(formData.job_role_id).map(level => (
                          <option key={level.id} value={level.level_number}>
                            L{level.level_number}{level.name ? ` - ${level.name}` : ''} ({Number(level.audit_points)} {t('points_short')})
                          </option>
                        ))
                      : [1, 2, 3, 4, 5, 6].map(level => (
                          <option key={level} value={level}>L{level}</option>
                        ))}
                  </select>
                </div>

                {/* Multi-shop Dropdown: assign 1 or multiple shops to this team member */}
                {shops.length > 0 && (
                  <div className="relative pt-2">
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      Assigned Shops (1 or multiple)
                    </label>
                    <div
                      className="min-h-[42px] w-full px-3 py-1.5 border border-gray-300 rounded-lg cursor-pointer bg-white flex flex-wrap gap-2 items-center focus-within:ring-2 focus-within:ring-primary-500 focus-within:border-transparent"
                      onClick={() => setIsShopDropdownOpen(!isShopDropdownOpen)}
                    >
                      {formData.shop_ids.length === 0 ? (
                        <span className="text-gray-400 text-sm">Select shops...</span>
                      ) : (
                        formData.shop_ids.map(sid => {
                          const shop = shops.find(s => s.id === sid);
                          return shop ? (
                            <span key={sid} className="inline-flex items-center px-2 py-0.5 rounded bg-primary-50 text-primary-700 text-xs font-medium border border-primary-100">
                              {shop.name}
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setFormData({ ...formData, shop_ids: formData.shop_ids.filter(id => id !== sid) });
                                }}
                                className="ml-1 text-primary-400 hover:text-primary-600 focus:outline-none"
                              >
                                &times;
                              </button>
                            </span>
                          ) : null;
                        })
                      )}
                      <div className="ml-auto">
                        <svg className={`h-5 w-5 text-gray-400 transition-transform ${isShopDropdownOpen ? 'rotate-180' : ''}`} viewBox="0 0 20 20" fill="currentColor">
                          <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
                        </svg>
                      </div>
                    </div>

                    {isShopDropdownOpen && (
                      <>
                        <div className="fixed inset-0 z-10" onClick={() => setIsShopDropdownOpen(false)}></div>
                        <div className="absolute z-20 mt-1 w-full bg-white shadow-xl border border-gray-200 rounded-lg max-h-48 overflow-y-auto py-1 ring-1 ring-black ring-opacity-5">
                          {shops.map(shop => {
                            const isSelected = formData.shop_ids.includes(shop.id);
                            return (
                              <label
                                key={shop.id}
                                className={`flex items-center px-4 py-2 hover:bg-primary-50 cursor-pointer transition-colors ${isSelected ? 'bg-primary-50/50' : ''}`}
                                onClick={(e) => {
                                  e.stopPropagation();
                                  let newIds = [...formData.shop_ids];
                                  if (isSelected) {
                                    newIds = newIds.filter(id => id !== shop.id);
                                  } else {
                                    newIds.push(shop.id);
                                  }
                                  setFormData({ ...formData, shop_ids: newIds });
                                }}
                              >
                                <div className={`w-4 h-4 border rounded mr-3 flex items-center justify-center transition-all ${isSelected ? 'bg-primary-600 border-primary-600' : 'border-gray-300 bg-white'}`}>
                                  {isSelected && (
                                    <svg className="w-3 h-3 text-white" fill="none" viewBox="0 0 24 24" stroke="currentColor">
                                      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                                    </svg>
                                  )}
                                </div>
                                <span className={`text-sm ${isSelected ? 'font-semibold text-primary-700' : 'text-gray-700'}`}>
                                  {shop.name}
                                </span>
                              </label>
                            );
                          })}
                        </div>
                      </>
                    )}
                    <p className="text-[10px] text-gray-400 mt-1 italic">
                      You can assign one or multiple shops to this team member for audit purposes.
                    </p>
                  </div>
                )}

                <div className="flex space-x-3 pt-4">
                  <button
                    type="button"
                    onClick={() => {
                      setIsModalOpen(false)
                      setEditingStaff(null)
                      setFormData({
                        name: '',
                        designation: '',
                        phone: '',
                        user_email: '',
                        user_password: '',
                        address: '',
                        joiningDate: '',
                        report_start_date: '',
                        report_end_date: '',
                        currentLevel: '1',
                        job_role_id: '',
                        shop_ids: []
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
                    {editingStaff ? t('update') : t('create')}
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
      </ModalPortal>
    </div>
  )
}

export default StaffManagement
