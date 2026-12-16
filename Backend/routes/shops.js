const express = require('express')
const router = express.Router()
const db = require('../config/database')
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

// Super Admin scope (branch_id IS NULL data): Super Admin role, or any user without a branch
function isSuperAdmin(user) {
  if (!user) return false
  const roleName = String(user.role || '').toLowerCase()
  return Number(user.roleId) === 1 || roleName.includes('super admin') || (Object.prototype.hasOwnProperty.call(user, 'branchId') && user.branchId == null)
}

// GET all shops: categories where is_shop = 1
router.get('/', async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) return res.status(401).json({ error: 'Unauthorized' })

    const isSuperAdminUser = isSuperAdmin(auth)
    let branchId = auth.branchId ?? auth.branch_id ?? null

    // If branchId is missing in token, check the users table directly (fallback)
    if (!isSuperAdminUser && !branchId) {
      const userId = auth.id || auth.userId || auth.user_id
      if (userId) {
        const [userRows] = await db.execute('SELECT branch_id FROM users WHERE id = ?', [userId])
        if (userRows.length > 0) {
          branchId = userRows[0].branch_id
        }
      }
    }

    let query = 'SELECT * FROM categories WHERE is_shop = 1'
    const params = []

    if (isSuperAdminUser) {
      query += ' AND branch_id IS NULL'
    } else if (branchId) {
      query += ' AND branch_id = ?'
      params.push(branchId)
    } else {
      // Final fallback: if specifically a staff user but no branch, they might see nothing unless we find their staff record's branch.
      // For now, return empty if no branch found to maintain security boundaries.
      query += ' AND 1=0'
    }

    query += ' ORDER BY name ASC'
    const [rows] = await db.execute(query, params)
    res.json(Array.isArray(rows) ? rows : [])
  } catch (error) {
    console.error('Error fetching shops:', error)
    res.status(500).json({ error: 'Failed to fetch shops' })
  }
})

// POST: Create a new shop (category with is_shop = 1)
router.post('/', requirePermission('categories.create'), async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) return res.status(401).json({ error: 'Unauthorized' })

    const superAdmin = isSuperAdmin(auth)
    const branchId = superAdmin ? null : auth.branchId || null
    const { name } = req.body

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Shop name is required' })
    }
    const normalizedName = String(name).trim()

    // Check for existing shop with same name in same branch/scope
    const dupQuery = `
      SELECT id FROM categories 
      WHERE LOWER(TRIM(name)) = LOWER(?) 
      AND branch_id ${superAdmin ? 'IS NULL' : '= ?'}
      AND is_shop = 1
      LIMIT 1
    `
    const [existing] = await db.execute(dupQuery, superAdmin ? [normalizedName] : [normalizedName, branchId])
    if (existing.length > 0) {
      return res.status(400).json({ error: 'Shop with this name already exists' })
    }

    // Insert as a category with is_shop = 1
    const [result] = await db.execute(
      'INSERT INTO categories (name, is_shop, branch_id, weight, audit_points) VALUES (?, 1, ?, 0, 0)',
      [normalizedName, branchId]
    )

    res.status(201).json({
      id: result.insertId,
      name: normalizedName,
      is_shop: 1,
      branch_id: branchId
    })
  } catch (error) {
    console.error('Error creating shop:', error)
    res.status(500).json({ error: 'Failed to create shop' })
  }
})

// PUT: Update a shop
router.put('/:id', requirePermission('categories.edit'), async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) return res.status(401).json({ error: 'Unauthorized' })

    const superAdmin = isSuperAdmin(auth)
    const branchId = auth.branchId ?? auth.branch_id ?? null
    const { name } = req.body

    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Shop name is required' })
    }
    const normalizedName = String(name).trim()

    // Verify it's a shop and belongs to user
    let checkQuery = 'SELECT id FROM categories WHERE id = ? AND is_shop = 1'
    const checkParams = [req.params.id]
    if (superAdmin) {
      checkQuery += ' AND branch_id IS NULL'
    } else if (branchId) {
      checkQuery += ' AND branch_id = ?'
      checkParams.push(branchId)
    } else {
      return res.status(403).json({ error: 'Forbidden' })
    }

    const [rows] = await db.execute(checkQuery, checkParams)
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Shop not found' })
    }

    // Check for duplicates
    const dupQuery = `
      SELECT id FROM categories 
      WHERE LOWER(TRIM(name)) = LOWER(?) 
      AND branch_id ${superAdmin ? 'IS NULL' : '= ?'}
      AND is_shop = 1
      AND id != ?
      LIMIT 1
    `
    const [existing] = await db.execute(dupQuery, superAdmin ? [normalizedName, req.params.id] : [normalizedName, branchId, req.params.id])
    if (existing.length > 0) {
      return res.status(400).json({ error: 'Shop with this name already exists' })
    }

    await db.execute('UPDATE categories SET name = ? WHERE id = ?', [normalizedName, req.params.id])
    res.json({ message: 'Shop updated successfully' })
  } catch (error) {
    console.error('Error updating shop:', error)
    res.status(500).json({ error: 'Failed to update shop' })
  }
})

// DELETE: Remove a shop
router.delete('/:id', requirePermission('categories.delete'), async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) return res.status(401).json({ error: 'Unauthorized' })

    const superAdmin = isSuperAdmin(auth)
    const branchId = auth.branchId ?? auth.branch_id ?? null

    // Check if it's a shop and accessible
    let checkQuery = 'SELECT id FROM categories WHERE id = ? AND is_shop = 1'
    const checkParams = [req.params.id]
    if (superAdmin) {
      checkQuery += ' AND branch_id IS NULL'
    } else if (branchId) {
      checkQuery += ' AND branch_id = ?'
      checkParams.push(branchId)
    } else {
      return res.status(403).json({ error: 'Forbidden' })
    }

    const [rows] = await db.execute(checkQuery, checkParams)
    if (rows.length === 0) {
      return res.status(404).json({ error: 'Shop not found' })
    }

    await db.execute('DELETE FROM categories WHERE id = ?', [req.params.id])
    res.json({ message: 'Shop deleted successfully' })
  } catch (error) {
    console.error('Error deleting shop:', error)
    res.status(500).json({ error: 'Failed to delete shop' })
  }
})

module.exports = router
