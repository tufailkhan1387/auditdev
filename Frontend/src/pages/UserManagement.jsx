import { useState, useEffect } from 'react'
import { motion, AnimatePresence } from 'framer-motion'
import { Plus, Edit, Trash2, Shield } from 'lucide-react'
import toast from 'react-hot-toast'
import { userService, branchService } from '../services/apiService'
import CustomDataTable from '../components/DataTable'
import { useI18n } from '../i18n.jsx'
import ModalPortal from '../components/ModalPortal'

const UserManagement = () => {
  const { t } = useI18n()
  const [users, setUsers] = useState([])
  const currentUserRaw = typeof window !== 'undefined' ? localStorage.getItem('user') : null
  let roleName = ''
  let roleId = null
  try {
    if (currentUserRaw) {
      const parsed = JSON.parse(currentUserRaw)
      roleName = (parsed.role || parsed.role_name || parsed.roleName || '').trim().toLowerCase()
      roleId = parsed.role_id ?? parsed.roleId ?? null
    }
  } catch {
    // ignore
  }
  const isSuperAdmin = roleId === 1 || roleName === 'super admin' || roleName === 'superadmin'
  const isBranchManager = roleName.includes('branch') && roleName.includes('manager')
  const canShowAddRole = isSuperAdmin || isBranchManager
  // Only Super Admin or Branch Manager can delete users; Employee must not see delete icon
  const canDeleteAnyUser = isSuperAdmin || isBranchManager
  let currentUserBranchId = null
  try {
    if (currentUserRaw) {
      const parsed = JSON.parse(currentUserRaw)
      currentUserBranchId = parsed.branchId ?? parsed.branch_id ?? null
    }
  } catch { /* ignore */ }
  const canDeleteUser = (row) => {
    if (!canDeleteAnyUser) return false
    if (row.id === parseInt(localStorage.getItem('user') ? JSON.parse(localStorage.getItem('user')).id : -1)) return false
    const rowRole = (row.role_name || '').toLowerCase()
    if (rowRole.includes('super admin') || rowRole === 'superadmin') return false
    if (isBranchManager && !isSuperAdmin) {
      const rowBranchId = row.branch_id ?? row.branchId ?? null
      return rowBranchId != null && currentUserBranchId != null && rowBranchId === currentUserBranchId
    }
    return true
  }
  const [roles, setRoles] = useState([])
  const [branches, setBranches] = useState([])
  const [isModalOpen, setIsModalOpen] = useState(false)
  const [isRoleModalOpen, setIsRoleModalOpen] = useState(false)
  const [editingUser, setEditingUser] = useState(null)
  const [searchTerm, setSearchTerm] = useState('')
  const [showStaffLogins, setShowStaffLogins] = useState(false)
  const [loading, setLoading] = useState(true)
  const [formData, setFormData] = useState({
    username: '',
    email: '',
    roleId: '',
    branchId: '',
    password: ''
  })
  const [roleFormData, setRoleFormData] = useState({
    name: '',
    permissions: []
  })
  const [editingRole, setEditingRole] = useState(null)
  const [viewingRole, setViewingRole] = useState(null)
  const [isViewPermissionsOpen, setIsViewPermissionsOpen] = useState(false)

  // Define all modules with their CRUD permissions
  const modulePermissions = [
    {
      module: 'dashboard',
      label: t('dashboard'),
      permissions: ['view']
    },
    {
      module: 'categories',
      label: t('categories'),
      permissions: ['view', 'create', 'edit', 'delete']
    },
    {
      module: 'subcategories',
      label: t('subcategories'),
      permissions: ['view', 'create', 'edit', 'delete']
    },
    {
      module: 'staff',
      label: t('staff'),
      permissions: ['view', 'create', 'edit', 'delete']
    },
    {
      module: 'tasks',
      label: t('tasks'),
      permissions: ['view', 'create', 'edit', 'delete']
    },
    {
      module: 'auditing',
      label: t('auditing'),
      permissions: ['view', 'create', 'edit', 'delete']
    },
    {
      module: 'level_management',
      label: t('level'),
      permissions: ['view', 'create', 'edit', 'delete']
    },
    {
      module: 'users',
      label: t('users'),
      permissions: ['view', 'create', 'edit', 'delete']
    },
    {
      module: 'branches',
      label: t('branches'),
      permissions: ['view', 'create', 'edit', 'delete']
    },
    {
      module: 'reports',
      label: t('reports'),
      permissions: ['view']
    }
  ]

  // Branches management: only Superadmin can see/assign it when adding or editing roles
  const visibleModulePermissions = isSuperAdmin
    ? modulePermissions
    : modulePermissions.filter((m) => m.module !== 'branches')

  // Generate permission strings from module structure (only visible modules for role form count)
  const getAllPermissions = () => {
    const perms = []
    visibleModulePermissions.forEach(mod => {
      mod.permissions.forEach(action => {
        perms.push(`${mod.module}.${action}`)
      })
    })
    return perms
  }

  useEffect(() => {
    fetchData()
  }, [showStaffLogins])

  const fetchData = async () => {
    try {
      setLoading(true)
      const [usersRes, rolesRes, branchesRes] = await Promise.all([
        userService.getAll(showStaffLogins ? { include_staff: 1 } : undefined),
        userService.getRoles(),
        branchService.getAll()
      ])

      if (usersRes.data) setUsers(usersRes.data)
      if (rolesRes.data) {
        const rolesWithParsed = rolesRes.data.map(role => ({
          ...role,
          permissions: typeof role.permissions === 'string' ? JSON.parse(role.permissions) : role.permissions
        }))
        setRoles(rolesWithParsed)
      }
      if (branchesRes.data) setBranches(branchesRes.data)
    } catch (error) {
      console.error('Error fetching data:', error)
      toast.error(t('failed_to_fetch_data'))
    } finally {
      setLoading(false)
    }
  }

  const handleUserSubmit = async (e) => {
    e.preventDefault()

    try {
      // Get current user's branchId from localStorage
      const currentUserRaw = localStorage.getItem('user')
      let currentBranchId = null
      try {
        if (currentUserRaw) {
          const currentUser = JSON.parse(currentUserRaw)
          currentBranchId = currentUser.branchId || currentUser.branch_id || null
        }
      } catch (e) {
        console.error('Error parsing current user:', e)
      }

      const data = {
        username: formData.username,
        email: formData.email,
        role_id: parseInt(formData.roleId),
        branch_id: currentBranchId, // Automatically use current user's branch
        password: formData.password
      }

      console.log('Creating/updating user with data:', { ...data, password: '***' })

      if (editingUser) {
        await userService.update(editingUser.id, data)
        toast.success(t('user_updated'))
      } else {
        await userService.create(data)
        toast.success(t('user_created'))
      }
      await fetchData()
      setIsModalOpen(false)
      setEditingUser(null)
      setFormData({ username: '', email: '', roleId: '', branchId: '', password: '' })
    } catch (error) {
      console.error('Error saving user:', error)
      const errorMessage = error.response?.data?.error || error.message || t('failed_to_save_user')
      toast.error(errorMessage)
    }
  }

  const handleRoleSubmit = async (e) => {
    e.preventDefault()

    try {
      if (editingRole) {
        await userService.updateRole(editingRole.id, {
          name: roleFormData.name,
          permissions: roleFormData.permissions
        })
        toast.success('Role updated successfully')
      } else {
        await userService.createRole({
          name: roleFormData.name,
          permissions: roleFormData.permissions
        })
        toast.success('Role created successfully')
      }
      await fetchData()
      setIsRoleModalOpen(false)
      setRoleFormData({ name: '', permissions: [] })
      setEditingRole(null)
    } catch (error) {
      console.error('Error saving role:', error)
      toast.error(error.response?.data?.error || `${t('failed_to_save')} ${t('role').toLowerCase()}`)
    }
  }

  const handleEditRole = (role) => {
    setEditingRole(role)
    setRoleFormData({
      name: role.name,
      permissions: Array.isArray(role.permissions) ? role.permissions : (typeof role.permissions === 'string' ? JSON.parse(role.permissions) : [])
    })
    setIsRoleModalOpen(true)
  }

  const handleDeleteRole = async (role) => {
    if (!window.confirm(`${t('confirm_delete_role')} "${role.name}"?`)) return
    try {
      await userService.deleteRole(role.id)
      toast.success(t('role_deleted') || 'Role deleted successfully')
      await fetchData()
    } catch (error) {
      const msg = error.response?.data?.error || error.message || (t('failed_to_delete') || 'Failed to delete')
      toast.error(msg)
    }
  }

  const handleEdit = (user) => {
    setEditingUser(user)
    setFormData({
      username: user.username,
      email: user.email,
      roleId: (user.role_id || user.roleId)?.toString() || '',
      branchId: (user.branch_id || user.branchId)?.toString() || '',
      password: ''
    })
    setIsModalOpen(true)
  }

  const handleDelete = async (id) => {
    // Get current user ID from localStorage
    const currentUser = localStorage.getItem('user')
    let currentUserId = null
    try {
      if (currentUser) {
        const parsed = JSON.parse(currentUser)
        currentUserId = parsed.id
      }
    } catch (e) {
      // Ignore parse errors
    }

    // Prevent self-deletion
    if (currentUserId && parseInt(id) === parseInt(currentUserId)) {
      toast.error('You cannot delete your own account')
      return
    }

    if (window.confirm(t('confirm_delete_user'))) {
      try {
        await userService.delete(id)
        toast.success('User deleted successfully')
        await fetchData()
      } catch (error) {
        console.error('Error deleting user:', error)
        const errorMessage = error.response?.data?.error || t('failed_to_delete_user')
        toast.error(errorMessage)
      }
    }
  }

  const togglePermission = (permission) => {
    setRoleFormData({
      ...roleFormData,
      permissions: roleFormData.permissions.includes(permission)
        ? roleFormData.permissions.filter(p => p !== permission)
        : [...roleFormData.permissions, permission]
    })
  }

  const toggleModulePermissions = (module, action) => {
    const permission = `${module}.${action}`
    togglePermission(permission)
  }

  const hasModulePermission = (module, action) => {
    return roleFormData.permissions.includes(`${module}.${action}`)
  }

  const toggleAllModulePermissions = (module) => {
    const mod = modulePermissions.find(m => m.module === module)
    if (!mod) return

    const modulePerms = mod.permissions.map(action => `${module}.${action}`)
    const allSelected = modulePerms.every(perm => roleFormData.permissions.includes(perm))

    if (allSelected) {
      // Remove all permissions for this module
      setRoleFormData({
        ...roleFormData,
        permissions: roleFormData.permissions.filter(p => !p.startsWith(`${module}.`))
      })
    } else {
      // Add all permissions for this module
      const newPerms = [...roleFormData.permissions]
      modulePerms.forEach(perm => {
        if (!newPerms.includes(perm)) {
          newPerms.push(perm)
        }
      })
      setRoleFormData({
        ...roleFormData,
        permissions: newPerms
      })
    }
  }

  const filteredUsers = users.filter(user =>
    (user.username || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (user.email || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
    (user.role_name || '').toLowerCase().includes(searchTerm.toLowerCase())
  )

  if (loading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-500">Loading users...</div>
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
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-800">{t('users')}</h1>
          <p className="text-sm sm:text-base text-gray-600 mt-1">{t('manage_users')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2 sm:gap-3">
          {canShowAddRole && (
            <motion.button
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              onClick={() => {
                setEditingRole(null)
                setRoleFormData({ name: '', permissions: [] })
                setIsRoleModalOpen(true)
              }}
              className="bg-secondary-600 text-white px-4 sm:px-6 py-2 sm:py-3 rounded-lg sm:rounded-xl flex items-center justify-center space-x-2 shadow-lg hover:bg-secondary-700 transition-colors text-sm sm:text-base flex-1 sm:flex-none"
            >
              <Shield className="w-4 h-4 sm:w-5 sm:h-5 flex-shrink-0" />
              <span className="whitespace-nowrap">{t('add_role')}</span>
            </motion.button>
          )}
          <motion.button
            whileHover={{ scale: 1.05 }}
            whileTap={{ scale: 0.95 }}
            onClick={() => setIsModalOpen(true)}
            className="bg-primary-600 text-white px-4 sm:px-6 py-2 sm:py-3 rounded-lg sm:rounded-xl flex items-center justify-center space-x-2 shadow-lg hover:bg-primary-700 transition-colors text-sm sm:text-base w-full sm:w-auto"
          >
            <Plus className="w-4 h-4 sm:w-5 sm:h-5 flex-shrink-0" />
            <span className="whitespace-nowrap">{t('add_user')}</span>
          </motion.button>
        </div>
      </motion.div>


      {/* Roles Table */}
      <motion.div
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="mb-6"
      >
        <h2 className="text-xl font-bold text-gray-800 mb-4">{t('roles')}</h2>
        <div className="bg-white rounded-xl shadow-lg overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead className="bg-gray-50">
                <tr>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    {t('role_name')}
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    {t('permissions')}
                  </th>
                  <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">
                    {t('actions')}
                  </th>
                </tr>
              </thead>
              <tbody className="bg-white divide-y divide-gray-200">
                {roles.map((role) => {
                  const perms = Array.isArray(role.permissions)
                    ? role.permissions
                    : (typeof role.permissions === 'string' ? JSON.parse(role.permissions) : [])
                  return (
                    <tr key={role.id} className="hover:bg-gray-50">
                      <td className="px-6 py-4 whitespace-nowrap">
                        <span className="px-3 py-1 bg-secondary-100 text-secondary-700 rounded-full text-sm font-medium">
                          {role.name}
                        </span>
                      </td>
                      <td className="px-6 py-4">
                        <div className="flex flex-wrap gap-1">
                          {perms.length > 0 ? (
                            perms.slice(0, 5).map((perm, idx) => (
                              <span
                                key={idx}
                                className="px-2 py-1 bg-primary-100 text-primary-700 rounded text-xs"
                              >
                                {perm}
                              </span>
                            ))
                          ) : (
                            <span className="text-sm text-gray-400">{t('no_permissions')}</span>
                          )}
                          {perms.length > 5 && (
                            <span className="px-2 py-1 bg-gray-100 text-gray-600 rounded text-xs">
                              +{perms.length - 5} {t('more')}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-6 py-4 whitespace-nowrap">
                        <div className="flex items-center space-x-2">
                          <button
                            onClick={() => {
                              setViewingRole(role)
                              setIsViewPermissionsOpen(true)
                            }}
                            className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition-colors"
                            title={t('view_permissions')}
                          >
                            <Shield className="w-4 h-4" />
                          </button>
                          <button
                            onClick={() => handleEditRole(role)}
                            className="p-2 text-primary-600 hover:bg-primary-50 rounded-lg transition-colors"
                            title={t('edit_role')}
                          >
                            <Edit className="w-4 h-4" />
                          </button>
                          {canShowAddRole && (
                            <button
                              onClick={() => handleDeleteRole(role)}
                              className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                              title={t('delete_role') || 'Delete role'}
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>
      </motion.div>

      {/* Users Table */}
      <CustomDataTable
        columns={[
          {
            name: t('username'),
            selector: (row) => row.username || '',
            sortable: true,
            cell: (row) => (
              <div className="flex items-center space-x-3">
                <div className="w-10 h-10 bg-gradient-to-br from-primary-500 to-secondary-500 rounded-full flex items-center justify-center text-white font-semibold">
                  {(row.username || 'U').charAt(0).toUpperCase()}
                </div>
                <span className="text-sm font-medium text-gray-800">{row.username}</span>
              </div>
            )
          },
          {
            name: t('email'),
            selector: (row) => row.email || '',
            sortable: true,
            cell: (row) => <span className="text-sm text-gray-600">{row.email}</span>
          },
          {
            name: t('role'),
            selector: (row) => row.role_name || t('unknown'),
            sortable: true,
            cell: (row) => (
              <span className="px-3 py-1 bg-primary-100 text-primary-700 rounded-full text-xs font-medium">
                {row.role_name || t('unknown')}
              </span>
            )
          },
          ...(isSuperAdmin
            ? [
              {
                name: t('branch'),
                // No branch = Super Admin scope (users created by Super Admin)
                selector: (row) => row.branch_name || 'Super Admin',
                sortable: true,
                cell: (row) => <span className="text-sm text-gray-600">{row.branch_name || 'Super Admin'}</span>
              }
            ]
            : []),
          {
            name: t('actions'),
            width: '120px',
            cell: (row) => (
              <div className="flex items-center justify-end space-x-2">
                <button
                  onClick={() => handleEdit(row)}
                  className="p-2 text-primary-600 hover:bg-primary-50 rounded-lg transition-colors"
                >
                  <Edit className="w-4 h-4" />
                </button>
                {canDeleteUser(row) && (
                  <button
                    onClick={() => handleDelete(row.id)}
                    className="p-2 text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                    title="Delete user"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                )}
              </div>
            ),
            ignoreRowClick: true,
            allowOverflow: true,
            button: true
          }
        ]}
        data={filteredUsers}
        loading={loading}
        pagination
        paginationPerPage={10}
        paginationRowsPerPageOptions={[10, 20, 50, 100]}
        subHeader
        subHeaderComponent={
          <div className="flex flex-col sm:flex-row sm:items-center gap-3 w-full lg:w-auto">
            <label className="inline-flex items-center gap-2 text-sm text-gray-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={showStaffLogins}
                onChange={(e) => setShowStaffLogins(e.target.checked)}
                className="w-4 h-4 rounded border-gray-300 text-primary-600 focus:ring-primary-500"
              />
              {t('show_staff_logins')}
            </label>
            <input
              type="text"
              placeholder="Search users..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full lg:w-80 px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 bg-white"
            />
          </div>
        }
      />

      {/* User Modal */}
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
                setEditingUser(null)
                setFormData({ username: '', email: '', roleId: '', branchId: '', password: '' })
              }}
            >
              <motion.div
                initial={{ scale: 0.9, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.9, opacity: 0 }}
                onClick={(e) => e.stopPropagation()}
                className="bg-white rounded-2xl p-6 w-full max-w-md mx-4 shadow-2xl max-h-[90vh] overflow-y-auto"
              >
                <h2 className="text-2xl font-bold text-gray-800 mb-6">
                  {editingUser ? t('edit_user') : t('add_user')}
                </h2>
                <form onSubmit={handleUserSubmit} className="space-y-4">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      {t('username')} *
                    </label>
                    <input
                      type="text"
                      required
                      value={formData.username}
                      onChange={(e) => setFormData({ ...formData, username: e.target.value })}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                      placeholder={t('enter_username')}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      {t('email')} *
                    </label>
                    <input
                      type="email"
                      required
                      autoComplete="off"
                      value={formData.email}
                      onChange={(e) => setFormData({ ...formData, email: e.target.value })}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                      placeholder={t('enter_email')}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      {t('role')} *
                    </label>
                    <select
                      required
                      value={formData.roleId}
                      onChange={(e) => setFormData({ ...formData, roleId: e.target.value })}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                    >
                      <option value="">{t('select_role')}</option>
                      {roles.map(role => (
                        <option key={role.id} value={role.id}>{role.name}</option>
                      ))}
                    </select>
                  </div>
                  {!editingUser && (
                    <div>
                      <label className="block text-sm font-medium text-gray-700 mb-2">
                        {t('password')} *
                      </label>
                      <input
                        type="password"
                        required
                        autoComplete="new-password"
                        value={formData.password}
                        onChange={(e) => setFormData({ ...formData, password: e.target.value })}
                        className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                        placeholder={t('enter_password')}
                      />
                    </div>
                  )}
                  <div className="flex space-x-3 pt-4">
                    <button
                      type="button"
                      onClick={() => {
                        setIsModalOpen(false)
                        setEditingUser(null)
                        setFormData({ username: '', email: '', roleId: '', branchId: '', password: '' })
                      }}
                      className="flex-1 px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
                    >
                      {t('cancel')}
                    </button>
                    <button
                      type="submit"
                      className="flex-1 px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors"
                    >
                      {editingUser ? t('update') : t('create')}
                    </button>
                  </div>
                </form>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* Role Modal */}
        <AnimatePresence>
          {isRoleModalOpen && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
              onClick={() => {
                setIsRoleModalOpen(false)
                setRoleFormData({ name: '', permissions: [] })
                setEditingRole(null)
              }}
            >
              <motion.div
                initial={{ scale: 0.9, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.9, opacity: 0 }}
                onClick={(e) => e.stopPropagation()}
                className="bg-white rounded-l-2xl p-6 w-full max-w-4xl shadow-2xl max-h-[90vh] overflow-y-auto"
              >
                <h2 className="text-2xl font-bold text-gray-800 mb-6">
                  {editingRole ? t('edit_role') : t('add_role')}
                </h2>
                <form onSubmit={handleRoleSubmit} className="space-y-6">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-2">
                      {t('role_name')} *
                    </label>
                    <input
                      type="text"
                      required
                      value={roleFormData.name}
                      onChange={(e) => setRoleFormData({ ...roleFormData, name: e.target.value })}
                      className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                      placeholder={t('role_name')}
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-4">
                      {t('permissions')} - {t('select_permissions_for_each_module')}
                    </label>
                    <div className="space-y-4 max-h-96 overflow-y-auto border border-gray-300 rounded-lg p-4 bg-gray-50">
                      {visibleModulePermissions.map((mod) => {
                        const modulePerms = mod.permissions.map(action => `${mod.module}.${action}`)
                        const allSelected = modulePerms.every(perm => roleFormData.permissions.includes(perm))
                        const someSelected = modulePerms.some(perm => roleFormData.permissions.includes(perm))

                        return (
                          <div key={mod.module} className="border-b border-gray-200 pb-4 last:border-b-0 last:pb-0">
                            <div className="flex items-center justify-between mb-3">
                              <label className="flex items-center space-x-2 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={allSelected}
                                  ref={(input) => {
                                    if (input) input.indeterminate = someSelected && !allSelected
                                  }}
                                  onChange={() => toggleAllModulePermissions(mod.module)}
                                  className="w-4 h-4 text-primary-600 rounded focus:ring-primary-500"
                                />
                                <span className="text-base font-semibold text-gray-800">{mod.label}</span>
                              </label>
                            </div>
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-3 ml-6">
                              {mod.permissions.map((action) => {
                                const permission = `${mod.module}.${action}`
                                const actionLabels = {
                                  view: t('view'),
                                  create: t('create'),
                                  edit: t('edit'),
                                  delete: t('delete')
                                }
                                return (
                                  <label
                                    key={permission}
                                    className="flex items-center space-x-2 cursor-pointer hover:bg-white p-2 rounded transition-colors"
                                  >
                                    <input
                                      type="checkbox"
                                      checked={roleFormData.permissions.includes(permission)}
                                      onChange={() => togglePermission(permission)}
                                      className="w-4 h-4 text-primary-600 rounded focus:ring-primary-500"
                                    />
                                    <span className="text-sm text-gray-700 capitalize">
                                      {actionLabels[action] || action}
                                    </span>
                                  </label>
                                )
                              })}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                    <p className="text-xs text-gray-500 mt-2">
                      {t('selected_permissions')}: {roleFormData.permissions.length} / {getAllPermissions().length}
                    </p>
                  </div>
                  <div className="flex space-x-3 pt-4">
                    <button
                      type="button"
                      onClick={() => {
                        setIsRoleModalOpen(false)
                        setRoleFormData({ name: '', permissions: [] })
                        setEditingRole(null)
                      }}
                      className="flex-1 px-4 py-2 border border-gray-300 rounded-lg hover:bg-gray-50 transition-colors"
                    >
                      {t('cancel')}
                    </button>
                    <button
                      type="submit"
                      className="flex-1 px-4 py-2 bg-secondary-600 text-white rounded-lg hover:bg-secondary-700 transition-colors"
                    >
                      {editingRole ? t('update_role') : t('create_role')}
                    </button>
                  </div>
                </form>
              </motion.div>
            </motion.div>
          )}
        </AnimatePresence>

        {/* View Permissions Modal */}
        <AnimatePresence>
          {isViewPermissionsOpen && viewingRole && (
            <motion.div
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              className="fixed inset-0 bg-black bg-opacity-50 flex items-center justify-center z-50 p-4"
              onClick={() => {
                setIsViewPermissionsOpen(false)
                setViewingRole(null)
              }}
            >
              <motion.div
                initial={{ scale: 0.9, opacity: 0 }}
                animate={{ scale: 1, opacity: 1 }}
                exit={{ scale: 0.9, opacity: 0 }}
                onClick={(e) => e.stopPropagation()}
                className="bg-white rounded-l-2xl p-6 w-full max-w-4xl shadow-2xl max-h-[90vh] overflow-y-auto"
              >
                <h2 className="text-2xl font-bold text-gray-800 mb-2">
                  {t('permissions_for')} {viewingRole.name}
                </h2>
                <p className="text-sm text-gray-600 mb-6">
                  {t('total_permissions')}: {Array.isArray(viewingRole.permissions) ? viewingRole.permissions.length : 0}
                </p>

                {(() => {
                  const perms = Array.isArray(viewingRole.permissions)
                    ? viewingRole.permissions
                    : (typeof viewingRole.permissions === 'string' ? JSON.parse(viewingRole.permissions) : [])

                  if (perms.length === 0) {
                    return (
                      <div className="text-center py-12">
                        <Shield className="w-16 h-16 text-gray-300 mx-auto mb-4" />
                        <p className="text-gray-500">{t('no_permissions')}</p>
                      </div>
                    )
                  }

                  // Group permissions by module
                  const grouped = {}
                  perms.forEach(perm => {
                    const [module, action] = perm.split('.')
                    if (!grouped[module]) {
                      grouped[module] = []
                    }
                    grouped[module].push({ permission: perm, action })
                  })

                  return (
                    <div className="space-y-4">
                      {visibleModulePermissions.map((mod) => {
                        const modulePerms = grouped[mod.module] || []
                        if (modulePerms.length === 0) return null

                        return (
                          <div key={mod.module} className="border border-gray-200 rounded-lg p-4 bg-gray-50">
                            <h3 className="text-lg font-semibold text-gray-800 mb-3">{mod.label}</h3>
                            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
                              {modulePerms.map(({ permission, action }) => {
                                const actionLabels = {
                                  view: t('view'),
                                  create: t('create'),
                                  edit: t('edit'),
                                  delete: t('delete')
                                }
                                return (
                                  <div
                                    key={permission}
                                    className="flex items-center space-x-2 px-3 py-2 bg-white rounded border border-primary-200"
                                  >
                                    <div className="w-2 h-2 bg-green-500 rounded-full"></div>
                                    <span className="text-sm text-gray-700 capitalize">
                                      {actionLabels[action] || action}
                                    </span>
                                  </div>
                                )
                              })}
                            </div>
                          </div>
                        )
                      })}

                      {/* Show any permissions that don't match known modules */}
                      {Object.keys(grouped).filter(m => !modulePermissions.find(mod => mod.module === m)).length > 0 && (
                        <div className="border border-gray-200 rounded-lg p-4 bg-gray-50">
                          <h3 className="text-lg font-semibold text-gray-800 mb-3">{t('other_permissions')}</h3>
                          <div className="flex flex-wrap gap-2">
                            {Object.keys(grouped)
                              .filter(m => !modulePermissions.find(mod => mod.module === m))
                              .flatMap(m => grouped[m])
                              .map(({ permission }) => (
                                <span
                                  key={permission}
                                  className="px-3 py-1 bg-gray-200 text-gray-700 rounded text-sm"
                                >
                                  {permission}
                                </span>
                              ))}
                          </div>
                        </div>
                      )}
                    </div>
                  )
                })()}

                <div className="flex justify-end mt-6 pt-4 border-t">
                  <button
                    onClick={() => {
                      setIsViewPermissionsOpen(false)
                      setViewingRole(null)
                    }}
                    className="px-6 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors"
                  >
                    {t('close')}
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

export default UserManagement
