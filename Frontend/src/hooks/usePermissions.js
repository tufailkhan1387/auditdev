import { useMemo } from 'react'

/**
 * Hook to check user permissions
 * Returns permission checking functions and current permissions
 */
export function usePermissions() {
  // Get user data from localStorage
  const userRaw = typeof window !== 'undefined' ? localStorage.getItem('user') : null
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
  
  const { permissions, roleId, roleName } = useMemo(() => {
    let perms = []
    let rId = undefined
    let rName = ''
    
    try {
      if (userRaw) {
        const parsed = JSON.parse(userRaw)
        perms = parsed.permissions || parsed.role_permissions || parsed.role?.permissions || []
        rId = parsed.role_id ?? parsed.roleId
        rName = parsed.role || parsed.role_name || parsed.roleName || ''
        
      }
    } catch (e) {
      console.error('Error parsing user from localStorage:', e)
    }
    
    // Fallback: try decode JWT payload if we don't have permissions or role info
    if (token) {
      try {
        const parts = token.split('.')
        if (parts.length === 3) {
          const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))
          // Use JWT data to fill in missing information
          if (!perms || perms.length === 0) {
            perms = payload.permissions || perms || []
          }
          if (!rId) {
            rId = payload.role_id ?? payload.roleId ?? rId
          }
          if (!rName) {
            rName = payload.role || payload.role_name || rName || ''
          }
          
        }
      } catch (e) {
        console.error('Error parsing JWT:', e)
      }
    }
    
    // Ensure permissions is an array
    if (!Array.isArray(perms)) {
      perms = []
    }
    
    // Check if Super Admin by role name if roleId not available
    const normalizedRoleName = (rName || '').toLowerCase().trim()
    if (!rId && (normalizedRoleName === 'super admin' || normalizedRoleName === 'superadmin')) {
      rId = 1
    }
    
    return { permissions: perms, roleId: rId, roleName: rName }
  }, [userRaw, token])
  
  /**
   * Check if user has a specific permission
   * @param {string} permission - Permission string (e.g., 'categories.view')
   * @returns {boolean}
   */
  const hasPermission = (permission) => {
    if (!permission) {
      return false
    }
    
    // Super Admin (roleId === 1 or role name contains "Super Admin") has all permissions
    const normalizedRoleName = (roleName || '').toLowerCase().trim()
    const isSuperAdmin = Number(roleId) === 1 ||
      normalizedRoleName === 'super admin' ||
      normalizedRoleName === 'superadmin' ||
      normalizedRoleName.includes('super admin')
    
    if (isSuperAdmin) {
      return true
    }
    
    if (!permissions || !Array.isArray(permissions)) {
      return false
    }
    
    if (permissions.length === 0) {
      return false
    }
    
    // Check exact permission match
    if (permissions.includes(permission)) {
      return true
    }
    
    // Check wildcard permissions (e.g., "categories.*" matches "categories.view")
    const [module] = permission.split('.')
    const wildcardPerm = `${module}.*`
    if (permissions.includes(wildcardPerm)) {
      return true
    }
    
    // Check if user has "manage" permission which grants all CRUD (backward compatibility)
    const action = permission.split('.')[1]
    const managePerm = `${module}.manage`
    if (permissions.includes(managePerm)) {
      return true
    }
    
    return false
  }
  
  /**
   * Check if user has any of the specified permissions
   * @param {string[]} permissionList - Array of permission strings
   * @returns {boolean}
   */
  const hasAnyPermission = (permissionList) => {
    if (!permissionList || !Array.isArray(permissionList)) return false
    if (Number(roleId) === 1) return true
    return permissionList.some(perm => hasPermission(perm))
  }
  
  /**
   * Check if user has all of the specified permissions
   * @param {string[]} permissionList - Array of permission strings
   * @returns {boolean}
   */
  const hasAllPermissions = (permissionList) => {
    if (!permissionList || !Array.isArray(permissionList)) return false
    if (Number(roleId) === 1) return true
    return permissionList.every(perm => hasPermission(perm))
  }
  
  /**
   * Check if user can view a module
   * @param {string} module - Module name (e.g., 'categories')
   * @returns {boolean}
   */
  const canView = (module) => {
    // If no module specified, allow access
    if (!module) {
      return true
    }
    
    // Super Admin always has access
    const normalizedRoleName = (roleName || '').toLowerCase().trim()
    const isSuperAdminUser = Number(roleId) === 1 ||
      normalizedRoleName === 'super admin' ||
      normalizedRoleName === 'superadmin' ||
      normalizedRoleName.includes('super admin')
    
    if (isSuperAdminUser) {
      return true
    }
    
    // Check for view permission
    const viewPermission = `${module}.view`
    return hasPermission(viewPermission)
  }
  
  /**
   * Check if user can create in a module
   * @param {string} module - Module name
   * @returns {boolean}
   */
  const canCreate = (module) => {
    return hasPermission(`${module}.create`)
  }
  
  /**
   * Check if user can edit in a module
   * @param {string} module - Module name
   * @returns {boolean}
   */
  const canEdit = (module) => {
    return hasPermission(`${module}.edit`)
  }
  
  /**
   * Check if user can delete in a module
   * @param {string} module - Module name
   * @returns {boolean}
   */
  const canDelete = (module) => {
    return hasPermission(`${module}.delete`)
  }
  
  // Check Super Admin status (robust: Number(roleId) so "1" from API works)
  const normalizedRoleName = (roleName || '').toLowerCase().trim()
  const isSuperAdmin = Number(roleId) === 1 || normalizedRoleName === 'super admin' || normalizedRoleName === 'superadmin' || normalizedRoleName.includes('super admin')
  // Branch Manager: role_id 2 or role name (seed: 'Branch Manager')
  const isBranchManager = Number(roleId) === 2 || normalizedRoleName.includes('branch manager')
  // Level (level_management): only Super Admin can edit/delete levels
  const canEditLevel = isSuperAdmin

  return {
    permissions,
    roleId,
    roleName,
    hasPermission,
    hasAnyPermission,
    hasAllPermissions,
    canView,
    canCreate,
    canEdit,
    canDelete,
    isSuperAdmin,
    isBranchManager,
    canEditLevel
  }
}
