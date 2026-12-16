/**
 * Subcategories: branch-based scope.
 *
 * RULES:
 * - Super Admin can only see and manage global subcategories (branch_id IS NULL).
 * - Branch users can only see and manage subcategories from their own branch (branch_id = their branch_id).
 * - When creating a subcategory, Super Admin sets branch_id = NULL, Branch users set branch_id = their branch_id.
 * - Subcategories must belong to categories accessible to the same user (same branch scope).
 */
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

// Get user ID from JWT token
function getUserId(auth) {
  if (!auth) return null
  if (auth.id != null) return auth.id
  if (auth.userId != null) return auth.userId
  if (auth.user_id != null) return auth.user_id
  return null
}

// Normalize name: trim and collapse multiple spaces (so "t2" and " t2 " match; no duplicate per category)
function normalizeSubcategoryName(str) {
  if (str == null || typeof str !== 'string') return ''
  return str.trim().replace(/\s+/g, ' ')
}

// Get all subcategories: Super Admin sees only global (branch_id IS NULL or user_id IS NULL), Branch users see only their branch's subcategories
router.get('/', async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) return res.status(401).json({ error: 'Unauthorized' })
    
    const superAdmin = isSuperAdmin(auth)
    const branchId = auth.branchId

    try {
      // Try with branch_id column if it exists
      let query = `SELECT s.*, c.name as category_name 
                   FROM subcategories s 
                   LEFT JOIN categories c ON s.category_id = c.id 
                   WHERE 1=1`
      const params = []

      if (superAdmin) {
        query += ' AND s.branch_id IS NULL AND (c.branch_id IS NULL OR c.id IS NULL)'
      } else if (branchId) {
        query += ' AND s.branch_id = ? AND (c.branch_id = ? OR c.id IS NULL)'
        params.push(branchId, branchId)
      } else {
        query += ' AND 1=0'
      }

      query += ' ORDER BY s.created_at DESC'
      const [r] = await db.execute(query, params)
      return res.json(Array.isArray(r) ? r : [])
    } catch (e) {
      // If branch_id column doesn't exist, use user_id JOIN approach
      if (e.code === 'ER_BAD_FIELD_ERROR' || e.code === 'ER_NO_SUCH_COLUMN') {
        let query = `SELECT s.*, c.name as category_name, u.branch_id as user_branch_id, cu.branch_id as category_user_branch_id
                     FROM subcategories s 
                     LEFT JOIN categories c ON s.category_id = c.id 
                     LEFT JOIN users u ON s.user_id = u.id
                     LEFT JOIN users cu ON c.user_id = cu.id
                     WHERE 1=1`
        const params = []

        if (superAdmin) {
          // Super Admin: only see subcategories where user_id IS NULL or user has no branch, and parent category is also global
          query += ' AND (s.user_id IS NULL OR u.branch_id IS NULL) AND (c.user_id IS NULL OR cu.branch_id IS NULL OR c.id IS NULL)'
        } else if (branchId) {
          // Branch user: only see subcategories from their branch and parent categories from their branch
          query += ' AND u.branch_id = ? AND (cu.branch_id = ? OR c.id IS NULL)'
          params.push(branchId, branchId)
        } else {
          query += ' AND 1=0'
        }

        query += ' ORDER BY s.created_at DESC'
        const [r] = await db.execute(query, params)
        // Remove temporary fields from response
        const result = Array.isArray(r) ? r.map(row => {
          const { user_branch_id, category_user_branch_id, ...rest } = row
          return rest
        }) : []
        return res.json(result)
      } else {
        throw e
      }
    }
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch subcategories' })
  }
})

// Get subcategories by category: Only if category and subcategories are accessible to the authenticated user
router.get('/category/:categoryId', async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) return res.status(401).json({ error: 'Unauthorized' })
    
    const superAdmin = isSuperAdmin(auth)
    const branchId = auth.branchId

    try {
      // Try with branch_id column if it exists
      // First verify the category is accessible
      let catQuery = 'SELECT id, branch_id FROM categories WHERE id = ?'
      const catParams = [req.params.categoryId]

      if (superAdmin) {
        catQuery += ' AND branch_id IS NULL'
      } else if (branchId) {
        catQuery += ' AND branch_id = ?'
        catParams.push(branchId)
      } else {
        return res.status(403).json({ error: 'Forbidden' })
      }

      const [catRows] = await db.execute(catQuery, catParams)
      if (catRows.length === 0) {
        return res.status(404).json({ error: 'Category not found or you do not have access to it' })
      }

      // Get subcategories for this category with same branch scope
      let query = 'SELECT s.* FROM subcategories s WHERE s.category_id = ?'
      const params = [req.params.categoryId]

      if (superAdmin) {
        query += ' AND s.branch_id IS NULL'
      } else if (branchId) {
        query += ' AND s.branch_id = ?'
        params.push(branchId)
      }

      const [r] = await db.execute(query, params)
      return res.json(Array.isArray(r) ? r : [])
    } catch (e) {
      // If branch_id column doesn't exist, use user_id JOIN approach
      if (e.code === 'ER_BAD_FIELD_ERROR' || e.code === 'ER_NO_SUCH_COLUMN') {
        // First verify the category is accessible
        let catQuery = `SELECT c.id, c.user_id, cu.branch_id as category_user_branch_id
                       FROM categories c 
                       LEFT JOIN users cu ON c.user_id = cu.id 
                       WHERE c.id = ?`
        const catParams = [req.params.categoryId]

        if (superAdmin) {
          catQuery += ' AND (c.user_id IS NULL OR cu.branch_id IS NULL)'
        } else if (branchId) {
          catQuery += ' AND cu.branch_id = ?'
          catParams.push(branchId)
        } else {
          return res.status(403).json({ error: 'Forbidden' })
        }

        const [catRows] = await db.execute(catQuery, catParams)
        if (catRows.length === 0) {
          return res.status(404).json({ error: 'Category not found or you do not have access to it' })
        }

        // Get subcategories for this category with same branch scope
        let query = `SELECT s.* 
                    FROM subcategories s 
                    LEFT JOIN users u ON s.user_id = u.id 
                    WHERE s.category_id = ?`
        const params = [req.params.categoryId]

        if (superAdmin) {
          query += ' AND (s.user_id IS NULL OR u.branch_id IS NULL)'
        } else if (branchId) {
          query += ' AND u.branch_id = ?'
          params.push(branchId)
        }

        const [r] = await db.execute(query, params)
        return res.json(Array.isArray(r) ? r : [])
      } else {
        throw e
      }
    }
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch subcategories' })
  }
})

// Get single subcategory: Only if accessible to the authenticated user
router.get('/:id', async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) return res.status(401).json({ error: 'Unauthorized' })
    
    const superAdmin = isSuperAdmin(auth)
    const branchId = auth.branchId

    try {
      // Try with branch_id column if it exists
      let query = 'SELECT * FROM subcategories WHERE id = ?'
      const params = [req.params.id]

      if (superAdmin) {
        query += ' AND branch_id IS NULL'
      } else if (branchId) {
        query += ' AND branch_id = ?'
        params.push(branchId)
      } else {
        return res.status(403).json({ error: 'Forbidden' })
      }

      const [rows] = await db.execute(query, params)
      if (rows.length === 0) {
        return res.status(404).json({ error: 'Subcategory not found or you do not have access to it' })
      }
      res.json(rows[0])
    } catch (e) {
      // If branch_id column doesn't exist, use user_id JOIN approach
      if (e.code === 'ER_BAD_FIELD_ERROR' || e.code === 'ER_NO_SUCH_COLUMN') {
        let query = `SELECT s.*, u.branch_id as user_branch_id 
                    FROM subcategories s 
                    LEFT JOIN users u ON s.user_id = u.id 
                    WHERE s.id = ?`
        const params = [req.params.id]

        if (superAdmin) {
          query += ' AND (s.user_id IS NULL OR u.branch_id IS NULL)'
        } else if (branchId) {
          query += ' AND u.branch_id = ?'
          params.push(branchId)
        } else {
          return res.status(403).json({ error: 'Forbidden' })
        }

        const [rows] = await db.execute(query, params)
        if (rows.length === 0) {
          return res.status(404).json({ error: 'Subcategory not found or you do not have access to it' })
        }
        const { user_branch_id, ...subcategory } = rows[0]
        res.json(subcategory)
      } else {
        throw e
      }
    }
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch subcategory' })
  }
})

// Create subcategory: Super Admin creates global (branch_id NULL or user_id NULL), Branch users create branch-specific
router.post('/', requirePermission('subcategories.create'), async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) return res.status(401).json({ error: 'Unauthorized' })
    
    const superAdmin = isSuperAdmin(auth)
    const userId = getUserId(auth)
    const branchId = superAdmin ? null : (auth.branchId || null)
    
    if (!superAdmin && !branchId) {
      return res.status(403).json({ error: 'Branch users must have a branch assigned' })
    }
    
    const { name, category_id } = req.body
    const normalizedName = normalizeSubcategoryName(name)
    if (!normalizedName) {
      return res.status(400).json({ error: 'Subcategory name is required.' })
    }

    const duplicateError = { error: 'A subcategory with this name already exists in this category. Please choose a different name.' }

    try {
      // Try with branch_id column if it exists
      // Verify the category is accessible to the user
      let catQuery = 'SELECT id, branch_id FROM categories WHERE id = ?'
      const catParams = [category_id]

      if (superAdmin) {
        catQuery += ' AND branch_id IS NULL'
      } else if (branchId) {
        catQuery += ' AND branch_id = ?'
        catParams.push(branchId)
      } else {
        return res.status(403).json({ error: 'Forbidden' })
      }

      const [catRows] = await db.execute(catQuery, catParams)
      if (catRows.length === 0) {
        return res.status(404).json({ error: 'Category not found or you do not have access to it' })
      }

      // Check duplicate name within the same category (case-insensitive, trimmed)
      const [existingDup] = await db.execute(
        'SELECT id FROM subcategories WHERE category_id = ? AND LOWER(TRIM(name)) = LOWER(?) LIMIT 1',
        [category_id, normalizedName]
      )
      if (existingDup.length > 0) {
        return res.status(400).json(duplicateError)
      }

      const [result] = await db.execute(
        'INSERT INTO subcategories (name, category_id, branch_id) VALUES (?, ?, ?)',
        [normalizedName, category_id, branchId]
      )
      return res.status(201).json({ id: result.insertId, name: normalizedName, category_id, branch_id: branchId })
    } catch (e) {
      // If branch_id column doesn't exist, use user_id instead
      if (e.code === 'ER_BAD_FIELD_ERROR' || e.code === 'ER_NO_SUCH_COLUMN') {
        // Verify the category is accessible using user_id JOIN
        let catQuery = `SELECT c.id, c.user_id, cu.branch_id as category_user_branch_id
                       FROM categories c 
                       LEFT JOIN users cu ON c.user_id = cu.id 
                       WHERE c.id = ?`
        const catParams = [category_id]

        if (superAdmin) {
          catQuery += ' AND (c.user_id IS NULL OR cu.branch_id IS NULL)'
        } else if (branchId) {
          catQuery += ' AND cu.branch_id = ?'
          catParams.push(branchId)
        } else {
          return res.status(403).json({ error: 'Forbidden' })
        }

        const [catRows] = await db.execute(catQuery, catParams)
        if (catRows.length === 0) {
          return res.status(404).json({ error: 'Category not found or you do not have access to it' })
        }

        // Check duplicate name within the same category (case-insensitive, trimmed)
        const [existingDupUser] = await db.execute(
          'SELECT id FROM subcategories WHERE category_id = ? AND LOWER(TRIM(name)) = LOWER(?) LIMIT 1',
          [category_id, normalizedName]
        )
        if (existingDupUser.length > 0) {
          return res.status(400).json(duplicateError)
        }

        // Insert with user_id (Super Admin uses NULL, branch users use their user_id)
        const insertUserId = superAdmin ? null : userId
        const [result] = await db.execute(
          'INSERT INTO subcategories (name, category_id, user_id) VALUES (?, ?, ?)',
          [normalizedName, category_id, insertUserId]
        )
        return res.status(201).json({ id: result.insertId, name: normalizedName, category_id, user_id: insertUserId })
      } else {
        throw e
      }
    }
  } catch (error) {
    if (error?.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ error: 'A subcategory with this name already exists in this category. Please choose a different name.' })
    }
    console.error(error)
    res.status(500).json({ error: 'Failed to create subcategory' })
  }
})

// Update subcategory: Only if accessible to the authenticated user
router.put('/:id', requirePermission('subcategories.edit'), async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) return res.status(401).json({ error: 'Unauthorized' })
    
    const superAdmin = isSuperAdmin(auth)
    const branchId = auth.branchId

    try {
      // Try with branch_id column if it exists
      // Check if subcategory exists and is accessible (include category_id for duplicate check)
      let query = 'SELECT id, branch_id, category_id FROM subcategories WHERE id = ?'
      const params = [req.params.id]

      if (superAdmin) {
        query += ' AND branch_id IS NULL'
      } else if (branchId) {
        query += ' AND branch_id = ?'
        params.push(branchId)
      } else {
        return res.status(403).json({ error: 'Forbidden' })
      }

      const [rows] = await db.execute(query, params)
      if (rows.length === 0) {
        return res.status(404).json({ error: 'Subcategory not found or you do not have access to it' })
      }

      // Verify the new category_id (if provided) is accessible to the user
      const { name, category_id } = req.body
      const normalizedName = normalizeSubcategoryName(name)
      if (!normalizedName) {
        return res.status(400).json({ error: 'Subcategory name is required.' })
      }
      const effectiveCategoryId = category_id != null ? category_id : (rows[0].category_id ?? rows[0].categoryId)
      if (category_id) {
        let catQuery = 'SELECT id, branch_id FROM categories WHERE id = ?'
        const catParams = [category_id]

        if (superAdmin) {
          catQuery += ' AND branch_id IS NULL'
        } else if (branchId) {
          catQuery += ' AND branch_id = ?'
          catParams.push(branchId)
        }

        const [catRows] = await db.execute(catQuery, catParams)
        if (catRows.length === 0) {
          return res.status(404).json({ error: 'Category not found or you do not have access to it' })
        }
      }

      // No duplicate name within the same category (exclude current subcategory)
      const [dupUpdate] = await db.execute(
        'SELECT id FROM subcategories WHERE category_id = ? AND LOWER(TRIM(name)) = LOWER(?) AND id != ? LIMIT 1',
        [effectiveCategoryId, normalizedName, req.params.id]
      )
      if (dupUpdate.length > 0) {
        return res.status(400).json({ error: 'A subcategory with this name already exists in this category. Please choose a different name.' })
      }

      const categoryIdToSet = category_id != null ? category_id : rows[0].category_id
      await db.execute('UPDATE subcategories SET name = ?, category_id = ? WHERE id = ?', [normalizedName, categoryIdToSet, req.params.id])
      res.json({ message: 'Subcategory updated successfully' })
    } catch (e) {
      // If branch_id column doesn't exist, use user_id JOIN approach
      if (e.code === 'ER_BAD_FIELD_ERROR' || e.code === 'ER_NO_SUCH_COLUMN') {
        // Check if subcategory exists and is accessible (include category_id for duplicate check)
        let query = `SELECT s.id, s.user_id, s.category_id, u.branch_id as user_branch_id 
                    FROM subcategories s 
                    LEFT JOIN users u ON s.user_id = u.id 
                    WHERE s.id = ?`
        const params = [req.params.id]

        if (superAdmin) {
          query += ' AND (s.user_id IS NULL OR u.branch_id IS NULL)'
        } else if (branchId) {
          query += ' AND u.branch_id = ?'
          params.push(branchId)
        } else {
          return res.status(403).json({ error: 'Forbidden' })
        }

        const [rows] = await db.execute(query, params)
        if (rows.length === 0) {
          return res.status(404).json({ error: 'Subcategory not found or you do not have access to it' })
        }

        // Verify the new category_id (if provided) is accessible using user_id JOIN
        const { name, category_id } = req.body
        const normalizedNameUpdate = normalizeSubcategoryName(name)
        if (!normalizedNameUpdate) {
          return res.status(400).json({ error: 'Subcategory name is required.' })
        }
        const effectiveCategoryIdUser = category_id != null ? category_id : (rows[0].category_id ?? rows[0].categoryId)
        if (category_id) {
          let catQuery = `SELECT c.id, c.user_id, cu.branch_id as category_user_branch_id
                         FROM categories c 
                         LEFT JOIN users cu ON c.user_id = cu.id 
                         WHERE c.id = ?`
          const catParams = [category_id]

          if (superAdmin) {
            catQuery += ' AND (c.user_id IS NULL OR cu.branch_id IS NULL)'
          } else if (branchId) {
            catQuery += ' AND cu.branch_id = ?'
            catParams.push(branchId)
          }

          const [catRows] = await db.execute(catQuery, catParams)
          if (catRows.length === 0) {
            return res.status(404).json({ error: 'Category not found or you do not have access to it' })
          }
        }

        // No duplicate name within the same category (exclude current subcategory)
        const [dupUpdateUser] = await db.execute(
          'SELECT id FROM subcategories WHERE category_id = ? AND LOWER(TRIM(name)) = LOWER(?) AND id != ? LIMIT 1',
          [effectiveCategoryIdUser, normalizedNameUpdate, req.params.id]
        )
        if (dupUpdateUser.length > 0) {
          return res.status(400).json({ error: 'A subcategory with this name already exists in this category. Please choose a different name.' })
        }

        const categoryIdToSetUser = category_id != null ? category_id : rows[0].category_id
        await db.execute('UPDATE subcategories SET name = ?, category_id = ? WHERE id = ?', [normalizedNameUpdate, categoryIdToSetUser, req.params.id])
        res.json({ message: 'Subcategory updated successfully' })
      } else {
        throw e
      }
    }
  } catch (error) {
    if (error?.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({ error: 'A subcategory with this name already exists in this category. Please choose a different name.' })
    }
    console.error(error)
    res.status(500).json({ error: 'Failed to update subcategory' })
  }
})

// Delete subcategory: Only if accessible to the authenticated user
router.delete('/:id', requirePermission('subcategories.delete'), async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) return res.status(401).json({ error: 'Unauthorized' })
    
    const superAdmin = isSuperAdmin(auth)
    const branchId = auth.branchId

    try {
      // Try with branch_id column if it exists
      // Check if subcategory exists and is accessible
      let query = 'SELECT id, branch_id FROM subcategories WHERE id = ?'
      const params = [req.params.id]

      if (superAdmin) {
        query += ' AND branch_id IS NULL'
      } else if (branchId) {
        query += ' AND branch_id = ?'
        params.push(branchId)
      } else {
        return res.status(403).json({ error: 'Forbidden' })
      }

      const [rows] = await db.execute(query, params)
      if (rows.length === 0) {
        return res.status(404).json({ error: 'Subcategory not found or you do not have access to it' })
      }
      
      await db.execute('DELETE FROM subcategories WHERE id = ?', [req.params.id])
      res.json({ message: 'Subcategory deleted successfully' })
    } catch (e) {
      // If branch_id column doesn't exist, use user_id JOIN approach
      if (e.code === 'ER_BAD_FIELD_ERROR' || e.code === 'ER_NO_SUCH_COLUMN') {
        // Check if subcategory exists and is accessible
        let query = `SELECT s.id 
                    FROM subcategories s 
                    LEFT JOIN users u ON s.user_id = u.id 
                    WHERE s.id = ?`
        const params = [req.params.id]

        if (superAdmin) {
          query += ' AND (s.user_id IS NULL OR u.branch_id IS NULL)'
        } else if (branchId) {
          query += ' AND u.branch_id = ?'
          params.push(branchId)
        } else {
          return res.status(403).json({ error: 'Forbidden' })
        }

        const [rows] = await db.execute(query, params)
        if (rows.length === 0) {
          return res.status(404).json({ error: 'Subcategory not found or you do not have access to it' })
        }
        
        await db.execute('DELETE FROM subcategories WHERE id = ?', [req.params.id])
        res.json({ message: 'Subcategory deleted successfully' })
      } else {
        throw e
      }
    }
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to delete subcategory' })
  }
})

module.exports = router
