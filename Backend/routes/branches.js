const express = require('express')
const router = express.Router()
const db = require('../config/database')
const jwt = require('jsonwebtoken')
const bcrypt = require('bcryptjs')

// Utility: find role id by name (case-insensitive). Returns null if not found.
async function getRoleIdByName(roleName) {
  const [rows] = await db.execute('SELECT id FROM roles WHERE LOWER(name) = LOWER(?) LIMIT 1', [roleName])
  return rows[0]?.id ?? null
}

function getUserFromRequest(req) {
  try {
    // Prefer Authorization: Bearer <token>, fallback to cookie
    const header = req.headers.authorization || ''
    const tokenFromHeader = header.startsWith('Bearer ') ? header.substring(7) : ''
    const tokenFromCookie = req.cookies?.[process.env.COOKIE_NAME || 'auth_token'] || ''
    const raw = tokenFromHeader || tokenFromCookie
    if (!raw) return null
    const payload = jwt.verify(raw, process.env.JWT_SECRET || 'your-secret-key')
    return payload
  } catch {
    return null
  }
}

async function getUserRoleName(userId) {
  const [rows] = await db.execute(
    'SELECT r.name AS role_name FROM users u LEFT JOIN roles r ON u.role_id = r.id WHERE u.id = ?',
    [userId]
  )
  return String(rows[0]?.role_name || '').toLowerCase()
}

async function isBranchOwner(userId, branchId) {
  const [rows] = await db.execute('SELECT owner_user_id FROM branches WHERE id = ?', [branchId])
  if (rows.length === 0) return false
  return Number(rows[0].owner_user_id) === Number(userId)
}

// Get all branches (auth required; branch users see only their branch)
router.get('/', async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    if (!user) return res.status(401).json({ error: 'Unauthorized' })
    const isSuper = ['super admin', 'superadmin'].includes(await getUserRoleName(user.id).catch(() => ''))
    
    // Check if user is super admin (also check JWT roleId)
    const isSuperAdmin = isSuper || user.roleId === 1 || 
      (user.role && String(user.role).toLowerCase().includes('super admin'))
    
    let query = `
      SELECT b.id, b.name, b.address, b.phone, b.email, b.created_at, b.updated_at, b.owner_user_id,
             (SELECT COUNT(*) FROM staff WHERE branch_id = b.id) as staff_count,
             (SELECT COUNT(*) FROM tasks WHERE branch_id = b.id OR branch_id IS NULL) as tasks_count,
             (SELECT COUNT(*) FROM audits a 
              JOIN staff s ON a.staff_id = s.id 
              WHERE s.branch_id = b.id AND a.status = 'completed') as completed_audits,
             (SELECT COALESCE(SUM(total_points), 0) FROM staff WHERE branch_id = b.id) as total_points
      FROM branches b
      WHERE 1=1
    `
    const params = []
    
    if (isSuperAdmin) {
      // Super admin: show all branches, including their own branch if they have one
      // No filter needed - show all branches
    } else if (user.branchId) {
      // Branch user: only show their branch
      query += ' AND b.id = ?'
      params.push(user.branchId)
    } else {
      // User with no branch assigned - show no branches (shouldn't happen but safe)
      query += ' AND 1=0'
    }
    
    query += ' ORDER BY b.created_at DESC'
    const [branches] = await db.execute(query, params)
    res.json(branches)
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch branches' })
  }
})

// Get single branch (auth required; all roles can read)
router.get('/:id', async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    if (!user) return res.status(401).json({ error: 'Unauthorized' })
    // Branch users can only view their branch
    const roleName = await getUserRoleName(user.id).catch(() => '')
    const isSuper = ['super admin', 'superadmin'].includes(roleName)
    
    // Check if user is super admin (also check JWT roleId and role)
    const isSuperAdmin = isSuper || user.roleId === 1 || 
      (user.role && String(user.role).toLowerCase().includes('super admin'))
    
    // Super admin can view any branch; branch users can only view their own branch
    if (!isSuperAdmin && user.branchId && Number(user.branchId) !== Number(req.params.id)) {
      return res.status(403).json({ error: 'Forbidden' })
    }
    const [branches] = await db.execute(`
      SELECT b.id, b.name, b.address, b.phone, b.email, b.created_at, b.updated_at, b.owner_user_id,
             (SELECT COUNT(*) FROM staff WHERE branch_id = b.id) as staff_count,
             (SELECT COUNT(*) FROM tasks WHERE branch_id = b.id OR branch_id IS NULL) as tasks_count,
             (SELECT COUNT(*) FROM audits a 
              JOIN staff s ON a.staff_id = s.id 
              WHERE s.branch_id = b.id AND a.status = 'completed') as completed_audits,
             (SELECT COALESCE(SUM(total_points), 0) FROM staff WHERE branch_id = b.id) as total_points
      FROM branches b
      WHERE b.id = ?
    `, [req.params.id])
    if (branches.length === 0) {
      return res.status(404).json({ error: 'Branch not found' })
    }
    res.json(branches[0])
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch branch' })
  }
})

// Create branch
router.post('/', async (req, res) => {
  try {
    // Only Super Admin can create branches
    const user = getUserFromRequest(req)
    if (!user) return res.status(401).json({ error: 'Unauthorized' })
    const roleName = await getUserRoleName(user.id).catch(() => '')
    const isSuper = ['super admin', 'superadmin'].includes(roleName)
    
    // Check if user is super admin (also check JWT roleId and role)
    const isSuperAdmin = isSuper || user.roleId === 1 || 
      (user.role && String(user.role).toLowerCase().includes('super admin'))
    
    if (!isSuperAdmin) {
      return res.status(403).json({ error: 'Only Super Admin can create branches' })
    }

    const { name, address, phone, email, owner_user_id, password } = req.body
    let passwordHash = null
    if (password && String(password).trim().length >= 6) {
      passwordHash = await bcrypt.hash(String(password).trim(), 10)
    }
    const [result] = await db.execute(
      'INSERT INTO branches (name, address, phone, email, owner_user_id, password_hash) VALUES (?, ?, ?, ?, ?, ?)',
      [name, address, phone, email, owner_user_id || null, passwordHash]
    )

    // Automatically create or update a branch login user that matches the provided email/password
    // So that branch can log in using the credentials entered during creation.
    // Strategy:
    // - If a user already exists with this email: update its role to Branch Manager and link branch_id.
    //   If password provided, update the user's password to the same hash.
    // - Else: create a new user with username derived from email or branch name, with Branch Manager role.
    const branchId = result.insertId
    if (email) {
      const [existingUsers] = await db.execute('SELECT id FROM users WHERE email = ? LIMIT 1', [email])
      // Find Branch Manager role id (fallback to any role containing 'branch')
      let branchRoleId = await getRoleIdByName('Branch Manager')
      if (!branchRoleId) {
        // Fallback search by partial name
        const [roleRows] = await db.execute("SELECT id FROM roles WHERE LOWER(name) LIKE '%branch%' LIMIT 1")
        branchRoleId = roleRows[0]?.id ?? null
      }
      // If still not found, do not block branch creation; skip user creation.
      if (branchRoleId) {
        if (existingUsers.length > 0) {
          const uid = existingUsers[0].id
          if (passwordHash) {
            await db.execute(
              'UPDATE users SET role_id = ?, branch_id = ?, password = ? WHERE id = ?',
              [branchRoleId, branchId, passwordHash, uid]
            )
          } else {
            await db.execute('UPDATE users SET role_id = ?, branch_id = ? WHERE id = ?', [
              branchRoleId,
              branchId,
              uid
            ])
          }
          await db.execute('UPDATE branches SET owner_user_id = ? WHERE id = ?', [uid, branchId])
        } else {
          const usernameFromEmail =
            (email && String(email).split('@')[0]) ||
            String(name || 'branch').toLowerCase().replace(/\s+/g, '')
          const userPasswordHash =
            passwordHash || (await bcrypt.hash((Date.now() + usernameFromEmail).toString(), 10))
          const [uRes] = await db.execute(
            'INSERT INTO users (username, email, password, role_id, branch_id) VALUES (?, ?, ?, ?, ?)',
            [usernameFromEmail, email, userPasswordHash, branchRoleId, branchId]
          )
          await db.execute('UPDATE branches SET owner_user_id = ? WHERE id = ?', [uRes.insertId, branchId])
        }
      }
    }

    res
      .status(201)
      .json({ id: branchId, name, address, phone, email, owner_user_id: owner_user_id || null })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to create branch' })
  }
})

// Update branch
router.put('/:id', async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    if (!user) return res.status(401).json({ error: 'Unauthorized' })
    const roleName = await getUserRoleName(user.id).catch(() => '')
    const isSuper = ['super admin', 'superadmin'].includes(roleName)
    
    // Check if user is super admin (also check JWT roleId and role)
    const isSuperAdmin = isSuper || user.roleId === 1 || 
      (user.role && String(user.role).toLowerCase().includes('super admin'))
    
    const owner = await isBranchOwner(user.id, req.params.id)
    // Allow Super Admin or Branch Owner
    if (!(isSuperAdmin || owner)) {
      return res.status(403).json({ error: 'Only Super Admin or Branch Owner can update branch' })
    }
    const { name, address, phone, email, password } = req.body
    // Update core fields
    await db.execute('UPDATE branches SET name = ?, address = ?, phone = ?, email = ? WHERE id = ?', [
      name, address, phone, email, req.params.id
    ])
    // Optionally update password if provided
    if (password && String(password).trim().length > 0) {
      const passwordHash = await bcrypt.hash(String(password).trim(), 10)
      await db.execute('UPDATE branches SET password_hash = ? WHERE id = ?', [passwordHash, req.params.id])
      // Keep branch login user in sync (create or update using branch email)
      const [rows] = await db.execute('SELECT name, email FROM branches WHERE id = ? LIMIT 1', [req.params.id])
      const email = rows[0]?.email
      const name = rows[0]?.name || 'branch'
      if (email) {
        const [existing] = await db.execute('SELECT id FROM users WHERE email = ? LIMIT 1', [email])
        let branchRoleId = await getRoleIdByName('Branch Manager')
        if (!branchRoleId) {
          const [roleRows] = await db.execute("SELECT id FROM roles WHERE LOWER(name) LIKE '%branch%' LIMIT 1")
          branchRoleId = roleRows[0]?.id ?? null
        }
        if (branchRoleId) {
          if (existing.length > 0) {
            await db.execute(
              'UPDATE users SET password = ?, role_id = ?, branch_id = ? WHERE id = ?',
              [passwordHash, branchRoleId, req.params.id, existing[0].id]
            )
          } else {
            const usernameFromEmail =
              (email && String(email).split('@')[0]) ||
              String(name).toLowerCase().replace(/\s+/g, '')
            const [uRes] = await db.execute(
              'INSERT INTO users (username, email, password, role_id, branch_id) VALUES (?, ?, ?, ?, ?)',
              [usernameFromEmail, email, passwordHash, branchRoleId, req.params.id]
            )
            await db.execute('UPDATE branches SET owner_user_id = ? WHERE id = ?', [uRes.insertId, req.params.id])
          }
        }
      }
    }
    res.json({ message: 'Branch updated successfully' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to update branch' })
  }
})

// Delete branch - only Super Admin can delete branches
router.delete('/:id', async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    if (!user) return res.status(401).json({ error: 'Unauthorized' })
    const roleName = await getUserRoleName(user.id).catch(() => '')
    const isSuper = ['super admin', 'superadmin'].includes(roleName)
    
    // Only Super Admin can delete branches
    const isSuperAdmin = isSuper || user.roleId === 1 || 
      (user.role && String(user.role).toLowerCase().includes('super admin'))
    
    if (!isSuperAdmin) {
      return res.status(403).json({ error: 'Only Super Admin can delete a branch' })
    }
    await db.execute('DELETE FROM branches WHERE id = ?', [req.params.id])
    res.json({ message: 'Branch deleted successfully' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to delete branch' })
  }
})

module.exports = router

