import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Edit, Trash2, RefreshCw, Calendar, Plus, Briefcase, Award, Clock } from 'lucide-react'
import toast from 'react-hot-toast'
import { jobRolesService } from '../services/apiService'
import { useI18n } from '../i18n.jsx'
import { usePermissions } from '../hooks/usePermissions'

const EMPTY_ROLE = { name: '', description: '' }
const EMPTY_LEVEL = { level_number: '', name: '', audit_points: '', upgrade_after_value: '', upgrade_after_unit: 'months', description: '' }

const inputClass =
  'w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500'

const LevelManagement = () => {
  const { t } = useI18n()
  const { canCreate, canEdit, canDelete, isSuperAdmin } = usePermissions()
  // Only Super Admin manages roles and levels (backend enforces the same)
  const showActions = isSuperAdmin
  const [roles, setRoles] = useState([])
  const [selectedRoleId, setSelectedRoleId] = useState(null)
  const [loading, setLoading] = useState(true)
  const [roleModal, setRoleModal] = useState(null) // { id?, name, description }
  const [levelModal, setLevelModal] = useState(null) // { id?, ...level fields }

  useEffect(() => {
    fetchRoles()
  }, [])

  const fetchRoles = async () => {
    try {
      setLoading(true)
      const response = await jobRolesService.getAll()
      const list = Array.isArray(response.data) ? response.data : []
      setRoles(list)
      setSelectedRoleId((prev) => (list.some((r) => r.id === prev) ? prev : list[0]?.id ?? null))
    } catch (error) {
      console.error('Error fetching job roles:', error)
      toast.error(error.response?.data?.error || t('failed_to_fetch_levels'))
    } finally {
      setLoading(false)
    }
  }

  const selectedRole = roles.find((r) => r.id === selectedRoleId) || null
  const roleLevels = selectedRole ? [...selectedRole.levels].sort((a, b) => a.level_number - b.level_number) : []

  const unitLabel = (unit) => t(`unit_${unit}`)
  const upgradeText = (level, isLast) => {
    if (isLast) return t('last_level_no_upgrade')
    if (!Number(level.upgrade_after_value)) return t('no_upgrade')
    return `${level.upgrade_after_value} ${unitLabel(level.upgrade_after_unit)}`
  }

  const saveRole = async (e) => {
    e.preventDefault()
    try {
      const data = { name: roleModal.name, description: roleModal.description || null }
      if (roleModal.id) {
        await jobRolesService.update(roleModal.id, data)
      } else {
        const res = await jobRolesService.create(data)
        if (res.data?.id) setSelectedRoleId(res.data.id)
      }
      toast.success(t('role_saved'))
      setRoleModal(null)
      await fetchRoles()
    } catch (error) {
      toast.error(error.response?.data?.error || t('failed_to_save_level'))
    }
  }

  const deleteRole = async (role) => {
    if (!window.confirm(`${role.name}: ${t('confirm_delete_job_role')}`)) return
    try {
      await jobRolesService.delete(role.id)
      toast.success(t('role_deleted'))
      await fetchRoles()
    } catch (error) {
      toast.error(error.response?.data?.error || t('failed_to_delete_level'))
    }
  }

  const openNewLevel = () => {
    const nextNumber = roleLevels.length ? Math.max(...roleLevels.map((l) => l.level_number)) + 1 : 1
    setLevelModal({ ...EMPTY_LEVEL, level_number: String(nextNumber) })
  }

  const openEditLevel = (level) => {
    setLevelModal({
      id: level.id,
      level_number: String(level.level_number),
      name: level.name || '',
      audit_points: String(Number(level.audit_points)),
      upgrade_after_value: String(level.upgrade_after_value ?? ''),
      upgrade_after_unit: level.upgrade_after_unit || 'months',
      description: level.description || ''
    })
  }

  const saveLevel = async (e) => {
    e.preventDefault()
    try {
      const data = {
        level_number: parseInt(levelModal.level_number, 10),
        name: levelModal.name || null,
        audit_points: levelModal.audit_points === '' ? 0 : parseFloat(levelModal.audit_points),
        upgrade_after_value: levelModal.upgrade_after_value === '' ? 0 : parseInt(levelModal.upgrade_after_value, 10),
        upgrade_after_unit: levelModal.upgrade_after_unit,
        description: levelModal.description || null
      }
      if (levelModal.id) {
        await jobRolesService.updateLevel(levelModal.id, data)
      } else {
        await jobRolesService.createLevel(selectedRole.id, data)
      }
      toast.success(t('level_saved'))
      setLevelModal(null)
      await fetchRoles()
    } catch (error) {
      toast.error(error.response?.data?.error || t('failed_to_save_level'))
    }
  }

  const deleteLevel = async (level) => {
    if (!window.confirm(`${t('level_label')} ${level.level_number}: ${t('confirm_delete_role_level')}`)) return
    try {
      await jobRolesService.deleteLevel(level.id)
      toast.success(t('level_deleted') || 'Level deleted')
      await fetchRoles()
    } catch (error) {
      toast.error(error.response?.data?.error || t('failed_to_delete_level'))
    }
  }

  const handleAutoUpgrade = async () => {
    if (!window.confirm(t('auto_upgrade_confirm'))) return
    try {
      const response = await jobRolesService.autoUpgrade()
      toast.success(response.data?.message || t('auto_upgrade_completed'))
    } catch (error) {
      console.error('Error auto-upgrading:', error)
      toast.error(t('failed_to_auto_upgrade'))
    }
  }

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-500">{t('loading_level_settings')}</div>
      </div>
    )
  }

  return (
    <div>
      <motion.div
        initial={{ opacity: 0, y: -20 }}
        animate={{ opacity: 1, y: 0 }}
        className="flex flex-col sm:flex-row sm:items-center justify-between gap-4"
      >
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl sm:text-3xl font-extrabold text-gray-800 tracking-tight leading-tight">{t('roles_levels_title')}</h1>
          <p className="text-sm sm:text-base text-gray-500 mt-1 font-medium">{t('roles_levels_desc')}</p>
        </div>
        {showActions && (
          <div className="flex flex-col sm:flex-row gap-2">
            {canCreate('level_management') && (
              <button
                onClick={() => setRoleModal({ ...EMPTY_ROLE })}
                className="bg-primary-600 text-white px-4 py-2.5 rounded-xl flex items-center justify-center space-x-2 shadow-md hover:bg-primary-700 transition-all text-sm font-bold"
              >
                <Plus className="w-4 h-4" />
                <span className="whitespace-nowrap">{t('add_role')}</span>
              </button>
            )}
            <button
              onClick={handleAutoUpgrade}
              className="bg-green-600 text-white px-4 py-2.5 rounded-xl flex items-center justify-center space-x-2 shadow-md hover:bg-green-700 transition-all text-sm font-bold"
            >
              <RefreshCw className="w-4 h-4" />
              <span className="whitespace-nowrap">{t('auto_upgrade_staff')}</span>
            </button>
          </div>
        )}
      </motion.div>

      {/* Info Card */}
      <div className="bg-blue-50 border-2 border-blue-200 rounded-xl p-5 mt-6">
        <div className="flex items-start space-x-3">
          <Calendar className="w-6 h-6 text-blue-600 mt-1" />
          <div>
            <h3 className="font-semibold text-blue-900 mb-2">{t('how_level_management_works')}</h3>
            <ul className="text-sm text-blue-800 space-y-1">
              <li>• {t('roles_info_1')}</li>
              <li>• {t('roles_info_2')}</li>
              <li>• {t('roles_info_3')}</li>
              <li>• {t('roles_info_4')}</li>
            </ul>
          </div>
        </div>
      </div>

      {roles.length === 0 ? (
        <div className="text-center py-12 text-gray-500 bg-white rounded-2xl mt-6">{t('no_job_roles')}</div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 mt-6">
          {/* Roles list */}
          <div className="bg-white rounded-2xl shadow-lg p-4 h-fit">
            <h2 className="text-sm font-bold text-gray-500 uppercase tracking-wide mb-3 px-2">{t('job_roles')}</h2>
            <div className="space-y-2">
              {roles.map((role) => {
                const active = role.id === selectedRoleId
                return (
                  <div
                    key={role.id}
                    onClick={() => setSelectedRoleId(role.id)}
                    className={`p-3 rounded-xl cursor-pointer border-2 transition-colors ${
                      active ? 'border-primary-400 bg-primary-50' : 'border-transparent hover:bg-gray-50'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <Briefcase className={`w-4 h-4 shrink-0 ${active ? 'text-primary-600' : 'text-gray-400'}`} />
                        <span className="font-semibold text-gray-800 break-words">{role.name}</span>
                      </div>
                      {showActions && (
                        <div className="flex items-center gap-1 shrink-0">
                          {canEdit('level_management') && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                setRoleModal({ id: role.id, name: role.name, description: role.description || '' })
                              }}
                              className="p-1.5 text-primary-600 hover:bg-primary-100 rounded-lg"
                              title={t('edit_role')}
                            >
                              <Edit className="w-4 h-4" />
                            </button>
                          )}
                          {canDelete('level_management') && (
                            <button
                              onClick={(e) => {
                                e.stopPropagation()
                                deleteRole(role)
                              }}
                              className="p-1.5 text-red-600 hover:bg-red-100 rounded-lg"
                              title={t('delete')}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                    <div className="text-xs text-gray-500 mt-1 ml-6">
                      {role.levels.length} {t('levels_word')} · {role.staff_count} {t('staff_count')} · {role.task_count} {t('task_count')}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>

          {/* Levels of selected role */}
          <div className="lg:col-span-2">
            {!selectedRole ? (
              <div className="text-center py-12 text-gray-500 bg-white rounded-2xl">{t('select_role_hint')}</div>
            ) : (
              <>
                <div className="flex items-center justify-between mb-4">
                  <div>
                    <h2 className="text-xl font-bold text-gray-800">{selectedRole.name}</h2>
                    {selectedRole.description && <p className="text-sm text-gray-500">{selectedRole.description}</p>}
                  </div>
                  {showActions && canCreate('level_management') && (
                    <button
                      onClick={openNewLevel}
                      className="bg-primary-50 text-primary-700 px-4 py-2 rounded-lg hover:bg-primary-100 transition-colors flex items-center space-x-2 text-sm font-semibold"
                    >
                      <Plus className="w-4 h-4" />
                      <span>{t('add_level')}</span>
                    </button>
                  )}
                </div>

                {roleLevels.length === 0 ? (
                  <div className="text-center py-12 text-gray-500 bg-white rounded-2xl">{t('no_role_levels')}</div>
                ) : (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <AnimatePresence>
                      {roleLevels.map((level, index) => {
                        const isLast = index === roleLevels.length - 1
                        return (
                          <motion.div
                            key={level.id}
                            initial={{ opacity: 0, scale: 0.95 }}
                            animate={{ opacity: 1, scale: 1 }}
                            exit={{ opacity: 0, scale: 0.95 }}
                            className="bg-white rounded-2xl shadow-lg p-5 border-2 border-transparent hover:border-primary-300 transition-colors"
                          >
                            <div className="flex items-center gap-3 mb-4">
                              <div className="w-12 h-12 bg-gradient-to-br from-primary-500 to-secondary-500 rounded-full flex items-center justify-center text-white text-xl font-bold shrink-0">
                                {level.level_number}
                              </div>
                              <div className="min-w-0">
                                <h3 className="text-lg font-bold text-gray-800 truncate">
                                  {level.name || `${t('level_label')} ${level.level_number}`}
                                </h3>
                                {level.description && <p className="text-xs text-gray-500 truncate">{level.description}</p>}
                              </div>
                            </div>
                            <div className="space-y-2 mb-4">
                              <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg">
                                <span className="text-sm text-gray-600 flex items-center gap-2">
                                  <Award className="w-4 h-4" /> {t('audit_points')}
                                </span>
                                <span className="font-semibold text-green-600">
                                  {Number(level.audit_points)} {t('points_short')}
                                </span>
                              </div>
                              <div className="flex items-center justify-between p-3 bg-gray-50 rounded-lg gap-2">
                                <span className="text-sm text-gray-600 flex items-center gap-2">
                                  <Clock className="w-4 h-4 shrink-0" /> {t('upgrade_after')}
                                </span>
                                <span className="font-semibold text-primary-600 text-right">{upgradeText(level, isLast)}</span>
                              </div>
                            </div>
                            {showActions && (
                              <div className="flex gap-2">
                                {canEdit('level_management') && (
                                  <button
                                    onClick={() => openEditLevel(level)}
                                    className="flex-1 bg-primary-50 text-primary-600 px-3 py-2 rounded-lg hover:bg-primary-100 transition-colors flex items-center justify-center space-x-2 text-sm"
                                  >
                                    <Edit className="w-4 h-4" />
                                    <span>{t('edit')}</span>
                                  </button>
                                )}
                                {canDelete('level_management') && (
                                  <button
                                    onClick={() => deleteLevel(level)}
                                    className="flex-1 bg-red-50 text-red-600 px-3 py-2 rounded-lg hover:bg-red-100 transition-colors flex items-center justify-center space-x-2 text-sm"
                                  >
                                    <Trash2 className="w-4 h-4" />
                                    <span>{t('delete')}</span>
                                  </button>
                                )}
                              </div>
                            )}
                          </motion.div>
                        )
                      })}
                    </AnimatePresence>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {/* Role modal */}
      <AnimatePresence>
        {roleModal && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
            onClick={() => setRoleModal(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl p-6 w-full max-w-md shadow-2xl"
            >
              <h2 className="text-2xl font-bold text-gray-800 mb-6">{roleModal.id ? t('edit_role') : t('add_role')}</h2>
              <form onSubmit={saveRole} className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">{t('role_name')} *</label>
                  <input
                    required
                    value={roleModal.name}
                    onChange={(e) => setRoleModal({ ...roleModal, name: e.target.value })}
                    className={inputClass}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">{t('description_optional')}</label>
                  <textarea
                    value={roleModal.description}
                    onChange={(e) => setRoleModal({ ...roleModal, description: e.target.value })}
                    className={inputClass}
                    rows="3"
                  />
                </div>
                <div className="flex space-x-3 pt-4">
                  <button
                    type="button"
                    onClick={() => setRoleModal(null)}
                    className="flex-1 px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
                  >
                    {t('cancel')}
                  </button>
                  <button type="submit" className="flex-1 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors">
                    {roleModal.id ? t('update') : t('create')}
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Level modal */}
      <AnimatePresence>
        {levelModal && selectedRole && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
            onClick={() => setLevelModal(null)}
          >
            <motion.div
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              onClick={(e) => e.stopPropagation()}
              className="bg-white rounded-2xl p-6 w-full max-w-md shadow-2xl max-h-[90vh] overflow-y-auto"
            >
              <h2 className="text-2xl font-bold text-gray-800 mb-1">{levelModal.id ? t('edit_level') : t('add_level')}</h2>
              <p className="text-sm text-gray-500 mb-6">{selectedRole.name}</p>
              <form onSubmit={saveLevel} className="space-y-4">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">{t('level_number')} *</label>
                    <input
                      type="number"
                      required
                      min="1"
                      value={levelModal.level_number}
                      onChange={(e) => setLevelModal({ ...levelModal, level_number: e.target.value })}
                      className={inputClass}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">{t('audit_points')} *</label>
                    <input
                      type="number"
                      required
                      min="0"
                      step="0.01"
                      value={levelModal.audit_points}
                      onChange={(e) => setLevelModal({ ...levelModal, audit_points: e.target.value })}
                      className={inputClass}
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">{t('level_name')}</label>
                  <input
                    value={levelModal.name}
                    onChange={(e) => setLevelModal({ ...levelModal, name: e.target.value })}
                    className={inputClass}
                    placeholder={`${t('level_label')} ${levelModal.level_number || ''}`}
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">{t('upgrade_after')}</label>
                  <div className="grid grid-cols-2 gap-3">
                    <input
                      type="number"
                      min="0"
                      value={levelModal.upgrade_after_value}
                      onChange={(e) => setLevelModal({ ...levelModal, upgrade_after_value: e.target.value })}
                      className={inputClass}
                      placeholder="0"
                    />
                    <select
                      value={levelModal.upgrade_after_unit}
                      onChange={(e) => setLevelModal({ ...levelModal, upgrade_after_unit: e.target.value })}
                      className={inputClass}
                    >
                      <option value="days">{t('unit_days')}</option>
                      <option value="months">{t('unit_months')}</option>
                      <option value="years">{t('unit_years')}</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">{t('description_optional')}</label>
                  <textarea
                    value={levelModal.description}
                    onChange={(e) => setLevelModal({ ...levelModal, description: e.target.value })}
                    className={inputClass}
                    rows="2"
                  />
                </div>
                <div className="flex space-x-3 pt-4">
                  <button
                    type="button"
                    onClick={() => setLevelModal(null)}
                    className="flex-1 px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
                  >
                    {t('cancel')}
                  </button>
                  <button type="submit" className="flex-1 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors">
                    {levelModal.id ? t('update') : t('create')}
                  </button>
                </div>
              </form>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export default LevelManagement
