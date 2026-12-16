const express = require('express')
const router = express.Router()
const db = require('../config/database')
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const { requirePermission } = require('../middleware/permissionMiddleware')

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

// Branch stored on the user's own row (Super Admin's JWT branchId is always null)
async function getOwnBranchId(userId) {
  const [rows] = await db.execute('SELECT branch_id FROM users WHERE id = ?', [userId])
  return rows[0]?.branch_id ?? null
}

// Get all users
router.get('/', requirePermission('users.view'), async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) {
      return res.status(401).json({ error: 'Unauthorized' })
    }
    
    // Check if user is super admin (role_id === 1 or role name contains "super admin")
    const isSuperAdmin = auth.roleId === 1 || 
      (auth.role && String(auth.role).toLowerCase().includes('super admin'))
    
    const includeStaff =
      req.query?.include_staff === '1' ||
      req.query?.include_staff === 1 ||
      String(req.query?.include_staff || '').toLowerCase() === 'true'

    let query = `
      SELECT u.*, r.name as role_name, r.id as role_id, b.name as branch_name
      FROM users u
      LEFT JOIN roles r ON u.role_id = r.id
      LEFT JOIN branches b ON u.branch_id = b.id
      WHERE 1=1
    `
    const params = []

    // Default behavior: hide staff-linked login users to keep "Users" cleaner.
    // If include_staff=1, return them too (useful when searching for duplicate emails).
    if (!includeStaff) {
      query += `
        AND u.staff_id IS NULL
        AND (r.name IS NULL OR LOWER(TRIM(r.name)) <> 'staff')
      `
    }
    
    if (isSuperAdmin) {
      // Super admin: users without a branch (created by Super Admin) and users of the Super Admin's
      // own branch (users.branch_id); always include self
      const saBranchId = await getOwnBranchId(auth.id)
      if (saBranchId != null) {
        query += ' AND (u.branch_id IS NULL OR u.branch_id = ? OR u.id = ?)'
        params.push(saBranchId, auth.id)
      } else {
        query += ' AND (u.branch_id IS NULL OR u.id = ?)'
        params.push(auth.id)
      }
    } else if (auth.branchId) {
      // Branch user: only show users from their branch
      query += ' AND u.branch_id = ?'
      params.push(auth.branchId)
    } else {
      // No branch assigned - return empty (shouldn't happen but safe)
      query += ' AND 1=0'
    }
    
    query += ' ORDER BY u.created_at DESC'
    const [users] = await db.execute(query, params)
    res.json(users)
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch users' })
  }
})

// Get single user
router.get('/:id', async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    const [users] = await db.execute(
      `
      SELECT u.*, r.name as role_name, b.name as branch_name
      FROM users u
      LEFT JOIN roles r ON u.role_id = r.id
      LEFT JOIN branches b ON u.branch_id = b.id
      WHERE u.id = ?
    `,
      [req.params.id]
    )
    if (users.length === 0) {
      return res.status(404).json({ error: 'User not found' })
    }
    // Branch users can only view users in their branch (or themselves)
    if (auth && auth.branchId) {
      const u = users[0]
      if (u.branch_id !== auth.branchId && u.id !== auth.id) {
        return res.status(403).json({ error: 'Forbidden' })
      }
    }
    res.json(users[0])
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch user' })
  }
})

// Create user (enforce single Super Admin)
router.post('/', requirePermission('users.create'), async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) {
      return res.status(401).json({ error: 'Unauthorized' })
    }
    
    const { username, email, password, role_id, branch_id } = req.body
    
    // Validate required fields
    if (!username || !email || !password || !role_id) {
      return res.status(400).json({ error: 'Username, email, password, and role are required' })
    }
    
    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10)

    // Determine branch_id: use provided branch_id, or current user's branch_id, or null
    let finalBranchId = branch_id || null
    
    // If branch_id not provided, use current user's branch_id (unless Super Admin)
    if (!finalBranchId && auth.branchId) {
      finalBranchId = auth.branchId
    }
    
    // Super Admin can create users without branch_id, but branch users must assign their branch
    const isSuperAdmin = auth.roleId === 1 || 
      (auth.role && String(auth.role).toLowerCase().includes('super admin'))
    
    // Users created by Super Admin have no branch: they work in the Super Admin scope
    // (see Super Admin's shops, categories, tasks and staff)
    if (isSuperAdmin) {
      finalBranchId = null
    }

    if (!isSuperAdmin && !finalBranchId) {
      return res.status(400).json({ error: 'Branch is required for non-Super Admin users' })
    }

    // Validate role exists and is assignable by this user (same visibility as GET /roles/all)
    if (role_id) {
      const [roles] = await db.execute('SELECT * FROM roles WHERE id = ?', [role_id])
      if (roles.length === 0) {
        return res.status(400).json({ error: 'Invalid role_id' })
      }
      const role = roles[0]
      const roleBranchId = role.branch_id != null ? role.branch_id : null
      if (isSuperAdmin) {
        if (roleBranchId !== null) {
          return res.status(403).json({ error: 'You can only assign Superadmin-created roles' })
        }
      } else {
        if (roleBranchId !== auth.branchId) {
          return res.status(403).json({ error: 'You can only assign roles belonging to your branch' })
        }
      }
      if (String(role.name).toLowerCase() === 'super admin') {
        const [countRows] = await db.execute('SELECT COUNT(*) AS cnt FROM users WHERE role_id = ?', [role_id])
        if ((countRows[0]?.cnt || 0) > 0) {
          return res.status(400).json({ error: 'A Super Admin already exists' })
        }
        finalBranchId = null
      }
    }

    console.log('Creating user:', { username, email, role_id, branch_id: finalBranchId })

    const [result] = await db.execute(
      'INSERT INTO users (username, email, password, role_id, branch_id) VALUES (?, ?, ?, ?, ?)',
      [username, email, hashedPassword, role_id, finalBranchId]
    )
    res.status(201).json({ id: result.insertId, username, email, role_id, branch_id: finalBranchId })
  } catch (error) {
    console.error('Error creating user:', error)
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ error: 'Username or email already exists' })
    }
    res.status(500).json({ error: 'Failed to create user: ' + error.message })
  }
})

// Update user (prevent creating another Super Admin)
router.put('/:id', requirePermission('users.edit'), async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) {
      return res.status(401).json({ error: 'Unauthorized' })
    }
    const { username, email, password, role_id, branch_id } = req.body

    const [existingRows] = await db.execute(
      `SELECT u.id, u.branch_id, u.role_id, r.name AS role_name
       FROM users u
       LEFT JOIN roles r ON u.role_id = r.id
       WHERE u.id = ?`,
      [req.params.id]
    )
    if (existingRows.length === 0) {
      return res.status(404).json({ error: 'User not found' })
    }
    const targetUser = existingRows[0]

    const isSuperAdmin =
      auth.roleId === 1 || (auth.role && String(auth.role).toLowerCase().includes('super admin'))
    const authBranchId = auth.branchId != null ? Number(auth.branchId) : null
    const authIsBranchScoped = authBranchId != null && !Number.isNaN(authBranchId) && authBranchId !== 0

    // Branch managers (and other branch-scoped users): may update users in their branch only — not Super Admin accounts
    if (!isSuperAdmin && authIsBranchScoped) {
      const targetBranchId = targetUser.branch_id != null ? Number(targetUser.branch_id) : null
      if (targetBranchId !== authBranchId) {
        return res.status(403).json({ error: 'You can only update users in your branch' })
      }
      const targetRoleName = (targetUser.role_name || '').toLowerCase()
      if (targetUser.role_id === 1 || targetRoleName.includes('super admin')) {
        return res.status(403).json({ error: 'Forbidden' })
      }
    }

    if (role_id) {
      const [roles] = await db.execute('SELECT * FROM roles WHERE id = ?', [role_id])
      if (roles.length === 0) {
        return res.status(400).json({ error: 'Invalid role_id' })
      }
      const role = roles[0]
      const roleBranchId = role.branch_id != null ? role.branch_id : null
      if (isSuperAdmin) {
        if (roleBranchId !== null) {
          return res.status(403).json({ error: 'You can only assign Superadmin-created roles' })
        }
      } else if (roleBranchId !== auth.branchId) {
        return res.status(403).json({ error: 'You can only assign roles belonging to your branch' })
      }
      if (String(role.name).toLowerCase() === 'super admin') {
        const [countRows] = await db.execute('SELECT COUNT(*) AS cnt FROM users WHERE role_id = ? AND id <> ?', [role_id, req.params.id])
        if ((countRows[0]?.cnt || 0) > 0) {
          return res.status(400).json({ error: 'A Super Admin already exists' })
        }
      }
    }

    // Super Admin edits keep the user's branch as it is (JWT branchId is null for Super Admin)
    const finalBranchId = isSuperAdmin
      ? targetUser.branch_id
      : (auth && auth.branchId ? auth.branchId : (branch_id || null))

    if (password) {
      const hashedPassword = await bcrypt.hash(password, 10)
      await db.execute(
        'UPDATE users SET username = ?, email = ?, password = ?, role_id = ?, branch_id = ? WHERE id = ?',
        [username, email, hashedPassword, role_id, finalBranchId, req.params.id]
      )
    } else {
      await db.execute(
        'UPDATE users SET username = ?, email = ?, role_id = ?, branch_id = ? WHERE id = ?',
        [username, email, role_id, finalBranchId, req.params.id]
      )
    }
    res.json({ message: 'User updated successfully' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to update user' })
  }
})

// Delete user
router.delete('/:id', requirePermission('users.delete'), async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) {
      return res.status(401).json({ error: 'Unauthorized' })
    }
    
    const userIdToDelete = parseInt(req.params.id, 10)
    const currentUserId = parseInt(auth.id, 10)
    
    // Prevent users from deleting their own account
    if (userIdToDelete === currentUserId) {
      return res.status(403).json({ error: 'You cannot delete your own account' })
    }
    
    // Check if trying to delete super admin
    const [userToDelete] = await db.execute(
      'SELECT u.*, r.name as role_name FROM users u LEFT JOIN roles r ON u.role_id = r.id WHERE u.id = ?',
      [userIdToDelete]
    )
    
    if (userToDelete.length === 0) {
      return res.status(404).json({ error: 'User not found' })
    }
    
    const isSuperAdminToDelete = userToDelete[0].role_id === 1 || 
      (userToDelete[0].role_name && String(userToDelete[0].role_name).toLowerCase().includes('super admin'))
    
    if (isSuperAdminToDelete) {
      return res.status(403).json({ error: 'Cannot delete Super Admin account' })
    }
    
    // Only Super Admin or Branch Manager can delete users. Branch Manager only their branch users.
    const isSuperAdmin = auth.roleId === 1 || 
      (auth.role && String(auth.role).toLowerCase().includes('super admin'))
    const authRoleLower = (auth.role && String(auth.role).toLowerCase()) || ''
    const isBranchManager = authRoleLower.includes('branch') && authRoleLower.includes('manager')

    if (!isSuperAdmin && !isBranchManager) {
      return res.status(403).json({ error: 'Only Super Admin or Branch Manager can delete users' })
    }
    if (isBranchManager && !isSuperAdmin) {
      // Branch Manager: can only delete users from their own branch
      if (userToDelete[0].branch_id !== auth.branchId) {
        return res.status(403).json({ error: 'You can only delete users from your own branch' })
      }
    }

    // Unlink any collaborator first, so staff.user_id never points at a deleted login
    await db.execute('UPDATE staff SET user_id = NULL WHERE user_id = ?', [userIdToDelete])
    await db.execute('DELETE FROM users WHERE id = ?', [req.params.id])
    res.json({ message: 'User deleted successfully' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to delete user' })
  }
})

// Get all roles: strict visibility by creator (same data flow as tasks).
// Superadmin: only roles where branch_id IS NULL. Branch: only roles where branch_id = their branch.
router.get('/roles/all', async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth || !auth.id) {
      return res.status(401).json({ error: 'Unauthorized' })
    }
    const roleName = String(auth.role || '').toLowerCase()
    const isSuperAdmin = Number(auth.roleId) === 1 || roleName.includes('super admin')

    let rows = []
    try {
      if (isSuperAdmin) {
        const [r] = await db.execute('SELECT * FROM `roles` WHERE branch_id IS NULL ORDER BY name')
        rows = Array.isArray(r) ? r : []
      } else if (auth.branchId != null) {
        const [r] = await db.execute('SELECT * FROM `roles` WHERE branch_id = ? ORDER BY name', [auth.branchId])
        rows = Array.isArray(r) ? r : []
      }
    } catch (dbErr) {
      console.error('GET /roles/all db error:', dbErr.code || dbErr.message || dbErr)
      try {
        const [r] = await db.execute('SELECT * FROM `roles` ORDER BY name')
        const all = Array.isArray(r) ? r : []
        const getBranchId = (row) => row && (row.branch_id != null ? row.branch_id : undefined)
        if (isSuperAdmin) {
          rows = all.filter((row) => getBranchId(row) == null)
        } else if (auth.branchId != null) {
          rows = all.filter((row) => getBranchId(row) === auth.branchId)
        }
      } catch (e2) {
        console.error('GET /roles/all fallback error:', e2.message || e2)
      }
    }
    return res.json(rows)
  } catch (error) {
    console.error('GET /roles/all error:', error)
    return res.json([])
  }
})

// Create role: same name allowed in different scopes (Superadmin vs branch). Unique per (name, branch_id).
router.post('/roles', requirePermission('users.create'), async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) {
      return res.status(401).json({ error: 'Unauthorized' })
    }
    const { name, permissions } = req.body
    const isSuperAdmin = auth.roleId === 1 ||
      (auth.role && String(auth.role).toLowerCase().includes('super admin'))
    const branchId = isSuperAdmin ? null : (auth.branchId ?? null)

    // Only Superadmin can assign branches.* permissions; strip them for non-SuperAdmin
    let perms = Array.isArray(permissions) ? [...permissions] : []
    if (!isSuperAdmin) {
      perms = perms.filter((p) => typeof p === 'string' && !p.startsWith('branches.'))
    }
    const permissionsJson = JSON.stringify(perms)

    // Pre-check: same name in this scope (Superadmin or this branch) already exists
    try {
      const [existing] = await db.execute(
        'SELECT id FROM roles WHERE name = ? AND ((? IS NULL AND branch_id IS NULL) OR branch_id = ?)',
        [name, branchId, branchId]
      )
      if (existing && existing.length > 0) {
        return res.status(400).json({
          error: 'This role name already exists in your scope. Use a different name for this scope (Superadmin or your branch).'
        })
      }
    } catch (e) {
      if (e.code !== 'ER_BAD_FIELD_ERROR' && e.code !== 'ER_NO_SUCH_COLUMN') throw e
    }

    try {
      const [result] = await db.execute(
        'INSERT INTO roles (name, permissions, branch_id) VALUES (?, ?, ?)',
        [name, permissionsJson, branchId]
      )
      return res.status(201).json({ id: result.insertId, name, permissions: perms, branch_id: branchId })
    } catch (err) {
      if (err.code !== 'ER_BAD_FIELD_ERROR' && err.code !== 'ER_NO_SUCH_COLUMN') throw err
      const [result] = await db.execute(
        'INSERT INTO roles (name, permissions) VALUES (?, ?)',
        [name, permissionsJson]
      )
      return res.status(201).json({ id: result.insertId, name, permissions: perms })
    }
  } catch (error) {
    console.error(error)
    if (error.code === 'ER_NO_REFERENCED_ROW_2') {
      return res.status(400).json({ error: 'Invalid branch_id' })
    }
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({
        error: 'This role name already exists in your scope. To allow the same name in different branches (and Superadmin), run the database migration: DB/migrations/fix_roles_unique_per_branch.sql'
      })
    }
    return res.status(500).json({ error: 'Failed to create role' })
  }
})

// Update role: Superadmin only Superadmin-created (branch_id NULL); branch only their branch's roles
router.put('/roles/:id', requirePermission('users.edit'), async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) {
      return res.status(401).json({ error: 'Unauthorized' })
    }
    let rows
    try {
      [rows] = await db.execute('SELECT id, branch_id FROM roles WHERE id = ?', [req.params.id])
    } catch (e) {
      if (e.code === 'ER_BAD_FIELD_ERROR' || e.code === 'ER_NO_SUCH_COLUMN') {
        [rows] = await db.execute('SELECT * FROM roles WHERE id = ?', [req.params.id])
        if (rows.length > 0) rows[0].branch_id = undefined
      } else throw e
    }
    if (!rows || rows.length === 0) {
      return res.status(404).json({ error: 'Role not found' })
    }
    const role = rows[0]
    const roleBranchId = role.branch_id
    const isSuperAdmin = auth.roleId === 1 ||
      (auth.role && String(auth.role).toLowerCase().includes('super admin'))
    if (roleBranchId !== undefined && roleBranchId !== null) {
      if (isSuperAdmin) {
        return res.status(403).json({ error: 'Superadmin can only edit Superadmin-created roles' })
      }
      if (roleBranchId !== auth.branchId) {
        return res.status(403).json({ error: 'You can only edit roles belonging to your branch' })
      }
    } else if (!isSuperAdmin) {
      return res.status(403).json({ error: 'You can only edit roles belonging to your branch' })
    }

    const { name, permissions } = req.body
    // Only Superadmin can assign branches.* permissions; strip them for non-SuperAdmin
    let perms = Array.isArray(permissions) ? [...permissions] : []
    if (!isSuperAdmin) {
      perms = perms.filter((p) => typeof p === 'string' && !p.startsWith('branches.'))
    }
    const permissionsJson = JSON.stringify(perms)

    // Pre-check: new name must not already exist in same scope (other than this role)
    try {
      const scopeBranchId = roleBranchId !== undefined && roleBranchId !== null ? roleBranchId : null
      const [existing] = await db.execute(
        'SELECT id FROM roles WHERE name = ? AND ((? IS NULL AND branch_id IS NULL) OR branch_id = ?) AND id != ?',
        [name, scopeBranchId, scopeBranchId, req.params.id]
      )
      if (existing && existing.length > 0) {
        return res.status(400).json({
          error: 'This role name already exists in your scope. Use a different name for this scope (Superadmin or your branch).'
        })
      }
    } catch (e) {
      if (e.code !== 'ER_BAD_FIELD_ERROR' && e.code !== 'ER_NO_SUCH_COLUMN') throw e
    }

    await db.execute(
      'UPDATE roles SET name = ?, permissions = ? WHERE id = ?',
      [name, permissionsJson, req.params.id]
    )
    res.json({ id: parseInt(req.params.id), name, permissions: perms })
  } catch (error) {
    console.error(error)
    if (error.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({
        error: 'This role name already exists in your scope. Run DB/migrations/fix_roles_unique_per_branch.sql to allow same name in different branches.'
      })
    }
    res.status(500).json({ error: 'Failed to update role' })
  }
})

// Delete role: Superadmin only Superadmin-created (branch_id NULL); branch only their branch's roles
router.delete('/roles/:id', requirePermission('users.delete'), async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) {
      return res.status(401).json({ error: 'Unauthorized' })
    }
    let rows
    try {
      [rows] = await db.execute('SELECT id, branch_id FROM roles WHERE id = ?', [req.params.id])
    } catch (e) {
      if (e.code === 'ER_BAD_FIELD_ERROR' || e.code === 'ER_NO_SUCH_COLUMN') {
        [rows] = await db.execute('SELECT * FROM roles WHERE id = ?', [req.params.id])
        if (rows.length > 0) rows[0].branch_id = undefined
      } else throw e
    }
    if (!rows || rows.length === 0) {
      return res.status(404).json({ error: 'Role not found' })
    }
    const role = rows[0]
    const roleBranchId = role.branch_id
    const isSuperAdmin = auth.roleId === 1 ||
      (auth.role && String(auth.role).toLowerCase().includes('super admin'))
    if (roleBranchId !== undefined && roleBranchId !== null) {
      if (isSuperAdmin) {
        return res.status(403).json({ error: 'Superadmin can only delete Superadmin-created roles' })
      }
      if (roleBranchId !== auth.branchId) {
        return res.status(403).json({ error: 'You can only delete roles belonging to your branch' })
      }
    } else if (!isSuperAdmin) {
      return res.status(403).json({ error: 'You can only delete roles belonging to your branch' })
    }

    const [users] = await db.execute('SELECT COUNT(*) as count FROM users WHERE role_id = ?', [req.params.id])
    if (users[0].count > 0) {
      return res.status(400).json({ error: 'Cannot delete role that is assigned to users' })
    }

    const [result] = await db.execute('DELETE FROM roles WHERE id = ?', [req.params.id])
    if (result.affectedRows === 0) {
      return res.status(404).json({ error: 'Role not found' })
    }
    res.json({ message: 'Role deleted successfully' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to delete role' })
  }
})

module.exports = router

