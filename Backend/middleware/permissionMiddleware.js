const db = require('../config/database')
const jwt = require('jsonwebtoken')

function getUserFromRequest(req) {
  try {
    const header = req.headers.authorization || ''
    const tokenFromHeader = header.startsWith('Bearer ') ? header.substring(7) : ''
    const tokenFromCookie = req.cookies?.[process.env.COOKIE_NAME || 'auth_token'] || ''
    const raw = tokenFromHeader || tokenFromCookie
    if (!raw) return null
    return jwt.verify(raw, process.env.JWT_SECRET || 'your-secret-key')
  } catch {
    return null
  }
}

// Get user role info from database
async function getUserRoleInfo(userId) {
  try {
    const [rows] = await db.execute(
      `SELECT r.id as role_id, r.name as role_name, r.permissions 
       FROM users u 
       LEFT JOIN roles r ON u.role_id = r.id 
       WHERE u.id = ?`,
      [userId]
    )
    
    if (rows.length === 0) return { roleId: null, roleName: '', permissions: [] }
    
    let permissions = rows[0].permissions
    if (typeof permissions === 'string') {
      try {
        permissions = JSON.parse(permissions)
      } catch {
        permissions = []
      }
    }
    
    return {
      roleId: rows[0].role_id,
      roleName: rows[0].role_name || '',
      permissions: normalizePermissions(permissions)
    }
  } catch (error) {
    console.error('Error fetching user role info:', error)
    return { roleId: null, roleName: '', permissions: [] }
  }
}

// Get user permissions from database (backward compatibility)
async function getUserPermissions(userId) {
  const info = await getUserRoleInfo(userId)
  return normalizePermissions(info.permissions)
}

// Normalize permissions to array of strings (handles JSON object, malformed data, etc.)
function normalizePermissions(perms) {
  if (!perms) return []
  if (Array.isArray(perms)) {
    return perms.filter(p => typeof p === 'string').map(p => String(p).trim()).filter(Boolean)
  }
  if (typeof perms === 'object') {
    // Handle { "tasks.view": true } or { "tasks": ["view"] } format
    const out = []
    for (const [k, v] of Object.entries(perms)) {
      if (v === true || v === 1) out.push(k)
      else if (Array.isArray(v)) v.forEach(a => out.push(`${k}.${a}`))
    }
    return out
  }
  return []
}

// Check if user has a specific permission
function hasPermission(userPermissions, requiredPermission) {
  if (!userPermissions || !Array.isArray(userPermissions)) return false
  
  // Helper: case-insensitive check (roles may store "Tasks.view" vs "tasks.view")
  const hasPerm = (p) => userPermissions.some(up => String(up).toLowerCase() === String(p).toLowerCase())
  
  // Super Admin (roleId === 1) has all permissions
  // Check this in the calling function by checking roleId
  
  // Check exact permission match (case-insensitive)
  if (hasPerm(requiredPermission)) return true
  
  // Check wildcard permissions (e.g., "categories.*" matches "categories.view")
  const wildcardPerm = requiredPermission.split('.')[0] + '.*'
  if (hasPerm(wildcardPerm)) return true
  
  // Check if user has "manage" permission which grants all CRUD (backward compatibility)
  const module = requiredPermission.split('.')[0]
  const action = requiredPermission.split('.')[1]
  if (userPermissions.includes(`${module}.manage`)) return true
  if (hasPerm(`${module}.manage`)) return true
  
  return false
}

// Middleware factory to check permissions
function requirePermission(requiredPermission) {
  return async (req, res, next) => {
    try {
      const user = getUserFromRequest(req)
      
      if (!user || !user.id) {
        return res.status(401).json({ error: 'Unauthorized' })
      }
      
      // Check Super Admin status - check multiple possible fields
      let roleId = user.roleId || user.role_id
      let roleName = (user.role || '').toLowerCase()
      
      // If roleId or roleName not in JWT, fetch from database
      if (!roleId || !roleName) {
        const roleInfo = await getUserRoleInfo(user.id)
        roleId = roleId || roleInfo.roleId
        roleName = roleName || (roleInfo.roleName || '').toLowerCase()
      }
      
      // Check if Super Admin by role ID (1) or role name (case-insensitive, partial match)
      const isSuperAdmin = Number(roleId) === 1 || 
        roleName === 'super admin' || 
        roleName === 'superadmin' ||
        (roleName && roleName.includes('super admin'))
      
      // Super Admin bypasses all permission checks
      if (isSuperAdmin) {
        console.log(`✅ Super Admin bypass - User ID: ${user.id}, Role ID: ${roleId}, Role: ${roleName}`)
        return next()
      }
      
      // Get permissions from JWT or fetch from database
      let userPermissions = user.permissions || []
      
      // If permissions not in JWT, fetch from database
      if (!userPermissions || userPermissions.length === 0) {
        userPermissions = await getUserPermissions(user.id)
      }
      userPermissions = normalizePermissions(userPermissions)
      
      // Check permission
      if (!hasPermission(userPermissions, requiredPermission)) {
        console.log(`❌ Permission denied - User ID: ${user.id}, Required: ${requiredPermission}, Has: ${JSON.stringify(userPermissions)}`)
        return res.status(403).json({ 
          error: 'Forbidden', 
          message: `You don't have permission to ${requiredPermission}` 
        })
      }
      
      // Attach permissions to request for use in route handlers
      req.userPermissions = userPermissions
      next()
    } catch (error) {
      console.error('Permission check error:', error)
      return res.status(500).json({ error: 'Permission check failed' })
    }
  }
}

// Check multiple permissions (user needs at least one)
function requireAnyPermission(...requiredPermissions) {
  return async (req, res, next) => {
    try {
      const user = getUserFromRequest(req)
      
      if (!user || !user.id) {
        return res.status(401).json({ error: 'Unauthorized' })
      }
      
      // Check Super Admin status - check multiple possible fields
      let roleId = user.roleId || user.role_id
      let roleName = (user.role || '').toLowerCase()
      
      // If roleId or roleName not in JWT, fetch from database
      if (!roleId || !roleName) {
        const roleInfo = await getUserRoleInfo(user.id)
        roleId = roleId || roleInfo.roleId
        roleName = roleName || (roleInfo.roleName || '').toLowerCase()
      }
      
      // Check if Super Admin by role ID (1) or role name (case-insensitive, partial match)
      const isSuperAdmin = Number(roleId) === 1 || 
        roleName === 'super admin' || 
        roleName === 'superadmin' ||
        (roleName && roleName.includes('super admin'))
      
      if (isSuperAdmin) {
        return next()
      }
      
      let userPermissions = user.permissions || []
      if (!userPermissions || userPermissions.length === 0) {
        userPermissions = await getUserPermissions(user.id)
      }
      userPermissions = normalizePermissions(userPermissions)
      
      const hasAny = requiredPermissions.some(perm => hasPermission(userPermissions, perm))
      
      if (!hasAny) {
        return res.status(403).json({ 
          error: 'Forbidden', 
          message: 'You do not have the required permissions' 
        })
      }
      
      req.userPermissions = userPermissions
      next()
    } catch (error) {
      console.error('Permission check error:', error)
      return res.status(500).json({ error: 'Permission check failed' })
    }
  }
}

// Allow any authenticated user (for read-only reference data like categories/subcategories)
function requireAuthenticated(req, res, next) {
  try {
    const user = getUserFromRequest(req)
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Unauthorized' })
    }
    req.user = user
    next()
  } catch (error) {
    console.error('Auth check error:', error)
    return res.status(500).json({ error: 'Authentication failed' })
  }
}

module.exports = {
  requirePermission,
  requireAnyPermission,
  requireAuthenticated,
  hasPermission,
  getUserPermissions,
  getUserRoleInfo
}
