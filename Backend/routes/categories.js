/**
 * Categories: branch-based scope.
 *
 * RULES:
 * - Super Admin can only see and manage global categories (branch_id IS NULL).
 * - Branch users can only see and manage categories from their own branch (branch_id = their branch_id).
 * - When creating a category, Super Admin sets branch_id = NULL, Branch users set branch_id = their branch_id.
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

// Get all categories: Super Admin sees only global (branch_id IS NULL or user_id IS NULL), Branch users see only their branch's categories
router.get('/', async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) return res.status(401).json({ error: 'Unauthorized' })

    const superAdmin = isSuperAdmin(auth)
    const branchId = auth.branchId ?? auth.branch_id ?? null ?? auth.branch_id ?? null

    // Try to use branch_id column if it exists, otherwise derive from user_id via JOIN
    let query, params = []

    try {
      // First, try with branch_id column (if it exists)
      query = 'SELECT * FROM categories WHERE 1=1'

      if (superAdmin) {
        query += ' AND branch_id IS NULL'
      } else if (branchId) {
        query += ' AND branch_id = ?'
        params.push(branchId)
      } else {
        query += ' AND 1=0'
      }

      query += ' ORDER BY created_at DESC'
      const [r] = await db.execute(query, params)
      return res.json(Array.isArray(r) ? r : [])
    } catch (e) {
      // If branch_id column doesn't exist, use user_id JOIN approach
      if (e.code === 'ER_BAD_FIELD_ERROR' || e.code === 'ER_NO_SUCH_COLUMN') {
        query = `SELECT c.*, u.branch_id as user_branch_id 
                 FROM categories c 
                 LEFT JOIN users u ON c.user_id = u.id 
                 WHERE 1=1`
        params = []

        if (superAdmin) {
          // Super Admin: only see categories where user_id IS NULL (global) or user has no branch
          query += ' AND (c.user_id IS NULL OR u.branch_id IS NULL)'
        } else if (branchId) {
          // Branch user: only see categories from their branch (where user's branch_id matches)
          query += ' AND u.branch_id = ?'
          params.push(branchId)
        } else {
          query += ' AND 1=0'
        }

        query += ' ORDER BY c.created_at DESC'
        const [r] = await db.execute(query, params)
        // Remove the temporary user_branch_id field from response
        const result = Array.isArray(r) ? r.map(row => {
          const { user_branch_id, ...rest } = row
          return rest
        }) : []
        return res.json(result)
      } else {
        throw e
      }
    }
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch categories' })
  }
})

// Get total weight: sum of weights for categories accessible to the authenticated user
router.get('/stats/total-weight', async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) return res.status(401).json({ error: 'Unauthorized' })

    const superAdmin = isSuperAdmin(auth)
    const branchId = auth.branchId ?? auth.branch_id ?? null

    try {
      // Try with branch_id column if it exists
      let query = 'SELECT SUM(weight) as total FROM categories WHERE 1=1'
      const params = []

      if (superAdmin) {
        query += ' AND branch_id IS NULL'
      } else if (branchId) {
        query += ' AND branch_id = ?'
        params.push(branchId)
      } else {
        return res.json({ totalWeight: 0 })
      }

      const [r] = await db.execute(query, params)
      const total = r[0]?.total || 0
      return res.json({ totalWeight: total })
    } catch (e) {
      // If branch_id column doesn't exist, use user_id JOIN approach
      if (e.code === 'ER_BAD_FIELD_ERROR' || e.code === 'ER_NO_SUCH_COLUMN') {
        let query = `SELECT SUM(c.weight) as total 
                     FROM categories c 
                     LEFT JOIN users u ON c.user_id = u.id 
                     WHERE 1=1`
        const params = []

        if (superAdmin) {
          query += ' AND (c.user_id IS NULL OR u.branch_id IS NULL)'
        } else if (branchId) {
          query += ' AND u.branch_id = ?'
          params.push(branchId)
        } else {
          return res.json({ totalWeight: 0 })
        }

        const [r] = await db.execute(query, params)
        const total = r[0]?.total || 0
        return res.json({ totalWeight: total })
      } else {
        throw e
      }
    }
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch total weight' })
  }
})

// Get single category: Only if accessible to the authenticated user
router.get('/:id', async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) return res.status(401).json({ error: 'Unauthorized' })

    const superAdmin = isSuperAdmin(auth)
    const branchId = auth.branchId ?? auth.branch_id ?? null

    try {
      // Try with branch_id column if it exists
      let query = 'SELECT * FROM categories WHERE id = ?'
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
        return res.status(404).json({ error: 'Category not found or you do not have access to it' })
      }
      res.json(rows[0])
    } catch (e) {
      // If branch_id column doesn't exist, use user_id JOIN approach
      if (e.code === 'ER_BAD_FIELD_ERROR' || e.code === 'ER_NO_SUCH_COLUMN') {
        let query = `SELECT c.*, u.branch_id as user_branch_id 
                     FROM categories c 
                     LEFT JOIN users u ON c.user_id = u.id 
                     WHERE c.id = ?`
        const params = [req.params.id]

        if (superAdmin) {
          query += ' AND (c.user_id IS NULL OR u.branch_id IS NULL)'
        } else if (branchId) {
          query += ' AND u.branch_id = ?'
          params.push(branchId)
        } else {
          return res.status(403).json({ error: 'Forbidden' })
        }

        const [rows] = await db.execute(query, params)
        if (rows.length === 0) {
          return res.status(404).json({ error: 'Category not found or you do not have access to it' })
        }
        const { user_branch_id, ...category } = rows[0]
        res.json(category)
      } else {
        throw e
      }
    }
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch category' })
  }
})

// Normalize category name: trim and collapse multiple spaces so "A   B" and "A B" match
function normalizeCategoryName(str) {
  if (str == null || typeof str !== 'string') return '';
  return str.trim().replace(/\s+/g, ' ');
}

// Get name from DB row (driver may return column as name, NAME, or Name)
function getRowName(row) {
  if (!row || typeof row !== 'object') return '';
  return row.name ?? row.NAME ?? row.Name ?? '';
}

// Create category: Super Admin creates global (branch_id NULL or user_id NULL), Branch users create branch-specific
router.post('/', requirePermission('categories.create'), async (req, res) => {
  try {
    const auth = getUserFromRequest(req);
    if (!auth) return res.status(401).json({ error: 'Unauthorized' });
console.log(auth, " auth ");
    const superAdmin = isSuperAdmin(auth);
    const userId = getUserId(auth);
    const branchId = superAdmin ? null : auth.branchId || null;

    if (!superAdmin && !branchId) {
      return res.status(403).json({ error: 'Branch users must have a branch assigned' });
    }

    const { name, weight = 0, audit_points = 0, auto_approve_all_staff = false } = req.body;

    // ✅ Validate + normalize name (trim + prevent empty)
    if (!name || !String(name).trim()) {
      return res.status(400).json({ error: 'Category name is required.' });
      console.log(name, " name ");
    }
    const normalizedName = String(name).trim();

    // Check if branch_id column exists by trying a simple query
    let hasBranchIdColumn = false;
    try {
      await db.execute('SELECT branch_id FROM categories LIMIT 1');
      hasBranchIdColumn = true;
    } catch (e) {
      if (e.code === 'ER_BAD_FIELD_ERROR' || e.code === 'ER_NO_SUCH_COLUMN') {
        console.log(e, " error 2 ");
        hasBranchIdColumn = false;
      } else {
        throw e;
        console.log(e, " error 3 ");
      }
    }

    // --------------------------
    // 1️⃣ Check name uniqueness globally (case-insensitive + trim-safe)
    // --------------------------
    const dupQuery = `
      SELECT id
      FROM categories
      WHERE LOWER(TRIM(name)) = LOWER(?)
      LIMIT 1
    `;
    const [existingDup] = await db.execute(dupQuery, [normalizedName]);

    if (existingDup.length > 0) {
      return res.status(400).json({
        error: 'Category name already exists. Please choose a different name.'
        
      });
      console.log(existingDup, " existing dup 4 ");
    }

    // --------------------------
    // 2️⃣ Check total weight in this branch/scope
    // --------------------------
    let currentTotal = 0;

    if (hasBranchIdColumn) {
      const weightQuery = `
        SELECT SUM(weight) as total
        FROM categories
        WHERE branch_id ${superAdmin ? 'IS NULL' : '= ?'}
      `;
      const weightParams = superAdmin ? [] : [branchId];
      const [weightResult] = await db.execute(weightQuery, weightParams);
      currentTotal = Number(weightResult[0]?.total || 0);
    } else {
      let weightQuery = `
        SELECT SUM(c.weight) as total
        FROM categories c
        LEFT JOIN users u ON c.user_id = u.id
        WHERE 1=1
      `;
      const weightParams = [];

      if (superAdmin) {
        weightQuery += ' AND (c.user_id IS NULL OR u.branch_id IS NULL)';
      } else if (branchId) {
        weightQuery += ' AND u.branch_id = ?';
        weightParams.push(branchId);
      }

      const [weightResult] = await db.execute(weightQuery, weightParams);
      currentTotal = Number(weightResult[0]?.total || 0);
    }

    const safeWeight = Number(weight || 0);
    if (Number.isNaN(safeWeight) || safeWeight < 0) {
      return res.status(400).json({ error: 'Weight must be a valid number >= 0' });
    }

    if (currentTotal + safeWeight > 100) {
      return res.status(400).json({
        error: `Total weight cannot exceed 100%. Current total: ${currentTotal}%`
      });
    }

    // --------------------------
    // 3️⃣ Insert category
    // --------------------------
    if (hasBranchIdColumn) {
      // Insert with branch_id
      const [result] = await db.execute(
        'INSERT INTO categories (name, weight, audit_points, auto_approve_all_staff, branch_id) VALUES (?, ?, ?, ?, ?)',
        [normalizedName, safeWeight, audit_points, auto_approve_all_staff ? 1 : 0, branchId]
      );

      return res.status(201).json({
        id: result.insertId,
        name: normalizedName,
        weight: safeWeight,
        audit_points,
        auto_approve_all_staff: auto_approve_all_staff ? 1 : 0,
        branch_id: branchId
      });
    } else {
      // Insert with user_id
      const insertUserId = superAdmin ? null : userId;
      const [result] = await db.execute(
        'INSERT INTO categories (name, weight, audit_points, auto_approve_all_staff, user_id) VALUES (?, ?, ?, ?, ?)',
        [normalizedName, safeWeight, audit_points, auto_approve_all_staff ? 1 : 0, insertUserId]
      );

      return res.status(201).json({
        id: result.insertId,
        name: normalizedName,
        weight: safeWeight,
        audit_points,
        auto_approve_all_staff: auto_approve_all_staff ? 1 : 0,
        user_id: insertUserId
      });
    }
  } catch (error) {
    // ✅ If you add a UNIQUE index in DB, this will gracefully handle duplicates too
    if (error?.code === 'ER_DUP_ENTRY') {
      return res.status(400).json({
        error: 'Category name already exists. Please choose a different name.'
      });
    }

    console.error(error);
    return res.status(500).json({ error: 'Failed to create category' });
  }
});



// Update category: Only if accessible to the authenticated user
router.put('/:id', requirePermission('categories.edit'), async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) return res.status(401).json({ error: 'Unauthorized' })

    const superAdmin = isSuperAdmin(auth)
    const branchId = auth.branchId ?? auth.branch_id ?? null

    // Check if branch_id column exists
    let hasBranchIdColumn = false;
    try {
      await db.execute('SELECT branch_id FROM categories LIMIT 1');
      hasBranchIdColumn = true;
    } catch (e) {
      if (e.code === 'ER_BAD_FIELD_ERROR' || e.code === 'ER_NO_SUCH_COLUMN') {
        hasBranchIdColumn = false;
      } else {
        throw e;
      }
    }

    // Check if category exists and is accessible
    let categoryExists = false;
    if (hasBranchIdColumn) {
      let query = 'SELECT id, branch_id FROM categories WHERE id = ?'
      const checkParams = [req.params.id]

      if (superAdmin) {
        query += ' AND branch_id IS NULL'
      } else if (branchId) {
        query += ' AND branch_id = ?'
        checkParams.push(branchId)
      } else {
        return res.status(403).json({ error: 'Forbidden' })
      }

      const [rows] = await db.execute(query, checkParams)
      categoryExists = rows.length > 0
    } else {
      let query = `SELECT c.id, c.user_id, u.branch_id as user_branch_id 
                   FROM categories c 
                   LEFT JOIN users u ON c.user_id = u.id 
                   WHERE c.id = ?`
      const checkParams = [req.params.id]

      if (superAdmin) {
        query += ' AND (c.user_id IS NULL OR u.branch_id IS NULL)'
      } else if (branchId) {
        query += ' AND u.branch_id = ?'
        checkParams.push(branchId)
      } else {
        return res.status(403).json({ error: 'Forbidden' })
      }

      const [rows] = await db.execute(query, checkParams)
      categoryExists = rows.length > 0
    }

    if (!categoryExists) {
      return res.status(404).json({ error: 'Category not found or you do not have access to it' })
    }

    const { name, weight, audit_points, auto_approve_all_staff, rate_all_employees } = req.body
    const rateAllVal =
      rate_all_employees === true ||
      rate_all_employees === 1 ||
      rate_all_employees === '1' ||
      String(rate_all_employees || '').toLowerCase() === 'true'
        ? 1
        : 0
    const trimmedName = (name || '').trim()
    if (!trimmedName) {
      return res.status(400).json({ error: 'Category name is required' })
    }

    // Check for duplicate name IN THIS BRANCH ONLY (excluding current category); different branches can have same name
    const duplicateError = { error: 'Category with this name already exists in this branch. Please choose a different name.' }
    if (hasBranchIdColumn) {
      const dupQuery = `
        SELECT id FROM categories
        WHERE LOWER(TRIM(name)) = LOWER(?)
        AND id != ?
        AND branch_id ${superAdmin ? 'IS NULL' : '= ?'}
      `
      const dupParams = superAdmin ? [trimmedName, req.params.id] : [trimmedName, req.params.id, branchId]
      const [existingDup] = await db.execute(dupQuery, dupParams)
      if (existingDup.length > 0) {
        return res.status(400).json(duplicateError)
      }
    } else {
      let dupUserQuery = `
        SELECT c.id FROM categories c
        LEFT JOIN users u ON c.user_id = u.id
        WHERE LOWER(TRIM(c.name)) = LOWER(?)
        AND c.id != ?
      `
      const dupUserParams = [trimmedName, req.params.id]
      if (superAdmin) {
        dupUserQuery += ' AND (c.user_id IS NULL OR u.branch_id IS NULL)'
      } else if (branchId) {
        dupUserQuery += ' AND u.branch_id = ?'
        dupUserParams.push(branchId)
      }
      const [existingDupUser] = await db.execute(dupUserQuery, dupUserParams)
      if (existingDupUser.length > 0) {
        return res.status(400).json(duplicateError)
      }
    }

    // Check total weight for accessible categories (excluding current category)
    let currentTotal = 0;
    if (hasBranchIdColumn) {
      let weightQuery = 'SELECT SUM(weight) as total FROM categories WHERE id != ?'
      const weightParams = [req.params.id]

      if (superAdmin) {
        weightQuery += ' AND branch_id IS NULL'
      } else if (branchId) {
        weightQuery += ' AND branch_id = ?'
        weightParams.push(branchId)
      }

      const [existing] = await db.execute(weightQuery, weightParams)
      currentTotal = existing[0]?.total || 0
    } else {
      let weightQuery = `SELECT SUM(c.weight) as total 
                        FROM categories c 
                        LEFT JOIN users u ON c.user_id = u.id 
                        WHERE c.id != ?`
      const weightParams = [req.params.id]

      if (superAdmin) {
        weightQuery += ' AND (c.user_id IS NULL OR u.branch_id IS NULL)'
      } else if (branchId) {
        weightQuery += ' AND u.branch_id = ?'
        weightParams.push(branchId)
      }

      const [existing] = await db.execute(weightQuery, weightParams)
      currentTotal = existing[0]?.total || 0
    }

    if (currentTotal + (weight || 0) > 100) {
      return res.status(400).json({ error: `Total weight cannot exceed 100%. Current total would be: ${currentTotal + (weight || 0)}%` })
    }

    // Update the category (rate_all_employees when column exists — used by auditing "rate all" flow)
    try {
      await db.execute(
        'UPDATE categories SET name = ?, weight = ?, audit_points = ?, auto_approve_all_staff = ?, rate_all_employees = ? WHERE id = ?',
        [trimmedName, weight || 0, audit_points || 0, auto_approve_all_staff ? 1 : 0, rateAllVal, req.params.id]
      )
    } catch (e) {
      if (e.code === 'ER_BAD_FIELD_ERROR' && String(e.message || '').includes('rate_all_employees')) {
        await db.execute(
          'UPDATE categories SET name = ?, weight = ?, audit_points = ?, auto_approve_all_staff = ? WHERE id = ?',
          [trimmedName, weight || 0, audit_points || 0, auto_approve_all_staff ? 1 : 0, req.params.id]
        )
      } else if (e.code === 'ER_BAD_FIELD_ERROR' && String(e.message || '').includes('auto_approve_all_staff')) {
        await db.execute('UPDATE categories SET name = ?, weight = ?, audit_points = ? WHERE id = ?', [trimmedName, weight || 0, audit_points || 0, req.params.id])
      } else throw e
    }
    res.json({ message: 'Category updated successfully' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to update category' })
  }
})

// Delete category: Only if accessible to the authenticated user
router.delete('/:id', requirePermission('categories.delete'), async (req, res) => {
  try {
    const auth = getUserFromRequest(req)
    if (!auth) return res.status(401).json({ error: 'Unauthorized' })

    const superAdmin = isSuperAdmin(auth)
    const branchId = auth.branchId ?? auth.branch_id ?? null

    try {
      // Try with branch_id column if it exists
      let query = 'SELECT id, branch_id FROM categories WHERE id = ?'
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
        return res.status(404).json({ error: 'Category not found or you do not have access to it' })
      }

      await db.execute('DELETE FROM categories WHERE id = ?', [req.params.id])
      res.json({ message: 'Category deleted successfully' })
    } catch (e) {
      // If branch_id column doesn't exist, use user_id JOIN approach
      if (e.code === 'ER_BAD_FIELD_ERROR' || e.code === 'ER_NO_SUCH_COLUMN') {
        let query = `SELECT c.id 
                    FROM categories c 
                    LEFT JOIN users u ON c.user_id = u.id 
                    WHERE c.id = ?`
        const params = [req.params.id]

        if (superAdmin) {
          query += ' AND (c.user_id IS NULL OR u.branch_id IS NULL)'
        } else if (branchId) {
          query += ' AND u.branch_id = ?'
          params.push(branchId)
        } else {
          return res.status(403).json({ error: 'Forbidden' })
        }

        const [rows] = await db.execute(query, params)
        if (rows.length === 0) {
          return res.status(404).json({ error: 'Category not found or you do not have access to it' })
        }

        await db.execute('DELETE FROM categories WHERE id = ?', [req.params.id])
        res.json({ message: 'Category deleted successfully' })
      } else {
        throw e
      }
    }
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to delete category' })
  }
})

module.exports = router
