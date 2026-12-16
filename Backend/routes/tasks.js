const express = require('express')
const router = express.Router()
const db = require('../config/database')
const jwt = require('jsonwebtoken')
const multer = require('multer')
const csv = require('csv-parser')
const { Readable } = require('stream')
const path = require('path')
const fs = require('fs')
const { requirePermission } = require('../middleware/permissionMiddleware')
const { getBranchId, getCategoryScope, getSubcategoryScope } = require('../utils/categoryScope')
const { findInSetLevel } = require('../utils/sqlCollateLevel')

// Configure multer for CSV imports (memory storage)
const uploadCSV = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype === 'text/csv' || file.originalname.endsWith('.csv')) {
      cb(null, true)
    } else {
      cb(new Error('Only CSV files are allowed'), false)
    }
  }
})

// Configure multer for task reference photos (disk storage)
const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = 'uploads/tasks'
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    cb(null, dir)
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9)
    cb(null, 'task-' + uniqueSuffix + path.extname(file.originalname))
  }
})

const uploadPhoto = multer({
  storage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true)
    } else {
      cb(new Error('Only images are allowed'), false)
    }
  }
})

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
const { body, param, validationResult } = require('express-validator')

// Get all tasks: Superadmin sees only Superadmin-created (branch_id NULL); branch sees Superadmin tasks + own branch's tasks
// Branch overrides: if branch has their own copy of a global task (parent_task_id set), show THEIR copy, hide the original
router.get('/', requirePermission('tasks.view'), async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    const isSuperAdmin = user && (Number(user.roleId) === 1 || (user.role && String(user.role).toLowerCase().includes('super admin')) || (Object.prototype.hasOwnProperty.call(user, 'branchId') && user.branchId == null)) // no branch (login token) = Super Admin scope
    const branchId = user && user.branchId

    let query = `
      SELECT t.*, c.name as category_name, s.name as subcategory_name
      FROM tasks t
      LEFT JOIN categories c ON t.category_id = c.id
      LEFT JOIN subcategories s ON t.subcategory_id = s.id
      WHERE 1=1
    `
    const params = []

    if (isSuperAdmin) {
      // Superadmin sees only global tasks (branch_id IS NULL)
      query += ' AND t.branch_id IS NULL'
    } else if (branchId) {
      // Branch sees:
      // 1. Global tasks that this branch has NOT overridden
      // 2. This branch's own tasks (including their overrides of global tasks)
      query += ` AND (
        (t.branch_id IS NULL AND NOT EXISTS (
          SELECT 1 FROM tasks override
          WHERE override.branch_id = ? AND override.parent_task_id = t.id
        ))
        OR t.branch_id = ?
      )`
      params.push(branchId, branchId)
    } else {
      query += ' AND 1=0'
    }

    query += ' ORDER BY t.created_at DESC'
    const [tasks] = await db.execute(query, params)
    res.json(tasks)
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch tasks' })
  }
})

// Paginated list with search (for large datasets)
router.get('/list', async (req, res) => {
  try {
    const {
      page = 1,
      limit = 20,
      search = '',
      category_id,
      subcategory_id,
      level,
      branch_id
    } = req.query

    const pageNum = Math.max(1, parseInt(page, 10) || 1)
    const pageSize = Math.min(10000, Math.max(1, parseInt(limit, 10) || 20))
    const offset = (pageNum - 1) * pageSize

    let where = 'WHERE 1=1'
    const params = []

    const user = getUserFromRequest(req)
    const isSuperAdmin = user && (Number(user.roleId) === 1 || (user.role && String(user.role).toLowerCase().includes('super admin')) || (Object.prototype.hasOwnProperty.call(user, 'branchId') && user.branchId == null)) // no branch (login token) = Super Admin scope
    const userBranchId = user && user.branchId
    if (isSuperAdmin) {
      // Superadmin: only Superadmin-created tasks (branch_id IS NULL)
      where += ' AND t.branch_id IS NULL'
    } else if (userBranchId) {
      // Branch: Superadmin tasks (NULL) + this branch's tasks
      where += ' AND (t.branch_id IS NULL OR t.branch_id = ?)'
      params.push(userBranchId)
    } else {
      where += ' AND 1=0'
    }
    if (category_id) {
      where += ' AND t.category_id = ?'
      params.push(category_id)
    }
    if (subcategory_id) {
      where += ' AND t.subcategory_id = ?'
      params.push(subcategory_id)
    }
    if (level) {
      where += ' AND t.level = ?'
      params.push(level)
    }
    if (search) {
      where += ' AND (c.name LIKE ? OR s.name LIKE ?)'
      const like = `%${search}%`
      params.push(like, like)
    }

    const baseFrom = `
      FROM tasks t
      LEFT JOIN categories c ON t.category_id = c.id
      LEFT JOIN subcategories s ON t.subcategory_id = s.id
    `

    // Count total
    const [countRows] = await db.execute(`SELECT COUNT(*) as total ${baseFrom} ${where}`, params)
    const total = countRows[0]?.total || 0

    // Fetch page
    const [rows] = await db.execute(
      `
      SELECT t.*, c.name as category_name, s.name as subcategory_name
      ${baseFrom}
      ${where}
      ORDER BY t.created_at DESC
      LIMIT ? OFFSET ?
      `,
      [...params, pageSize, offset]
    )

    res.json({
      items: rows,
      page: pageNum,
      limit: pageSize,
      total,
      totalPages: Math.ceil(total / pageSize)
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch tasks (paginated)' })
  }
})

// Get tasks by category and subcategory (Superadmin: only NULL; branch: NULL + own)
router.get('/filter', requirePermission('tasks.view'), async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    const isSuperAdmin = user && (Number(user.roleId) === 1 || (user.role && String(user.role).toLowerCase().includes('super admin')) || (Object.prototype.hasOwnProperty.call(user, 'branchId') && user.branchId == null)) // no branch (login token) = Super Admin scope
    const branchId = user && user.branchId

    const { category_id, subcategory_id } = req.query
    let query = `
      SELECT t.*, c.name as category_name, s.name as subcategory_name
      FROM tasks t
      LEFT JOIN categories c ON t.category_id = c.id
      LEFT JOIN subcategories s ON t.subcategory_id = s.id
      WHERE 1=1
    `
    const params = []

    if (isSuperAdmin) {
      query += ' AND t.branch_id IS NULL'
    } else if (branchId) {
      query += ' AND (t.branch_id IS NULL OR t.branch_id = ?)'
      params.push(branchId)
    } else {
      query += ' AND 1=0'
    }
    if (category_id) {
      query += ' AND t.category_id = ?'
      params.push(category_id)
    }
    if (subcategory_id) {
      query += ' AND t.subcategory_id = ?'
      params.push(subcategory_id)
    }

    query += ' ORDER BY t.created_at DESC'
    const [tasks] = await db.execute(query, params)
    res.json(tasks)
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch tasks' })
  }
})

// Create task
// Helper to map MySQL errors to descriptive API errors
function mapDbError(error) {
  // Common MySQL/MariaDB error codes
  const code = error.code || error.errno
  const sqlMessage = error.sqlMessage || error.message

  // Check constraint violation (e.g., level range)
  if (
    code === 'ER_CHECK_CONSTRAINT_VIOLATED' ||
    code === 'ER_CHECK_CONSTRAINT_VIOLATED_NAME' ||
    code === 'ER_CONSTRAINT_FAILED' || // MariaDB sometimes reports this
    error.errno === 3819 ||            // MySQL 8
    error.errno === 4022 ||            // MariaDB codes seen in some builds
    error.errno === 4025 ||
    /check constraint/i.test(String(sqlMessage))
  ) {
    const isLevel = /level/i.test(String(sqlMessage))
    return {
      status: 400,
      body: {
        // Put a human-friendly message in "error" so the frontend toast shows it
        error: isLevel ? 'Level must be between 1 and 6' : 'Constraint violation',
        message: isLevel ? 'Level must be between 1 and 6' : 'One or more values violate a database constraint',
        details: sqlMessage
      }
    }
  }
  // Foreign key constraint — likely invalid category/subcategory/branch
  if (code === 'ER_NO_REFERENCED_ROW_2' || code === 'ER_NO_REFERENCED_ROW' || error.errno === 1452) {
    return {
      status: 400,
      body: {
        error: 'ForeignKeyViolation',
        message: 'Category, subcategory, or branch reference does not exist',
        details: sqlMessage
      }
    }
  }
  // Duplicate key
  if (code === 'ER_DUP_ENTRY' || error.errno === 1062) {
    return {
      status: 409,
      body: {
        error: 'Duplicate',
        message: 'A record with the same unique value already exists',
        details: sqlMessage
      }
    }
  }
  // Default
  return {
    status: 500,
    body: {
      error: 'DatabaseError',
      message: 'Unexpected database error occurred',
      details: sqlMessage
    }
  }
}

// Create task with validation and descriptive errors
router.post(
  '/',
  requirePermission('tasks.create'),
  uploadPhoto.single('reference_photo'),
  [
    body('category_id').isInt({ min: 1 }).withMessage('category_id is required and must be a positive integer'),
    body('subcategory_id').isInt({ min: 1 }).withMessage('subcategory_id is required and must be a positive integer'),
    body('level').custom((value) => {
      // Handle array or single value (FormData might send array or multiple entries)
      const values = Array.isArray(value) ? value : String(value).split(',').filter(v => v.trim())
      if (values.length === 0) return false
      return values.every(v => {
        const n = parseInt(v)
        return !isNaN(n) && n >= 1
      })
    }).withMessage('level must be an integer of 1 or higher, or a list/array of such integers'),
    body('points').isInt({ min: 0 }).withMessage('points must be a non-negative integer'),
    body('task_details').isString().trim().notEmpty().withMessage('task_details is required'),
    body('branch_id').optional({ nullable: true }).isInt({ min: 1 }).withMessage('branch_id must be a positive integer if provided')
  ],
  async (req, res) => {
    const errors = validationResult(req)
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'ValidationError',
        message: 'Invalid request body',
        details: errors.array().map(e => ({ field: e.path, message: e.msg }))
      })
    }

    try {
      const user = getUserFromRequest(req)
      const isSuperAdmin = user && (Number(user.roleId) === 1 || (user.role && String(user.role).toLowerCase().includes('super admin')) || (Object.prototype.hasOwnProperty.call(user, 'branchId') && user.branchId == null)) // no branch (login token) = Super Admin scope
      const { category_id, subcategory_id, level, points, task_details, branch_id } = req.body
      
      // Determine levels to process (merge into string)
      let levelsArr = []
      if (Array.isArray(level)) {
        levelsArr = level.map(l => parseInt(l))
      } else if (typeof level === 'string' && level.includes(',')) {
        levelsArr = level.split(',').map(l => parseInt(l.trim())).filter(l => !isNaN(l))
      } else {
        levelsArr = [parseInt(level)]
      }
      levelsArr = [...new Set(levelsArr)].sort((a,b) => a-b)
      const levelsStr = levelsArr.join(',')
      const jobRoleId = req.body.job_role_id ? (parseInt(req.body.job_role_id, 10) || null) : null

      const effectiveBranchId = isSuperAdmin ? null : (user && user.branchId ? user.branchId : (branch_id || null))
      const reference_photo = req.file ? `/uploads/tasks/${req.file.filename}` : null

      // Create SINGLE task record with comma-separated levels
      const [result] = await db.execute(
        'INSERT INTO tasks (category_id, subcategory_id, level, points, task_details, branch_id, reference_photo, job_role_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
        [category_id, subcategory_id, levelsStr, points, task_details || null, effectiveBranchId || null, reference_photo, jobRoleId]
      )
      const taskId = result.insertId

      // Auto-create pending audits for current month for all relevant staff
      // logic: staff current_level must be IN the task's levels string
      const monthStrQuery = `
        INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points, created_at)
        SELECT s.id, ?, ?, ?, 'pending', 0, NOW()
        FROM staff s
        WHERE (? IS NULL OR s.branch_id = ?)
          AND ${findInSetLevel('CAST(s.current_level AS CHAR)', '?')} > 0 AND s.job_role_id <=> COALESCE(?, s.job_role_id)
          AND NOT EXISTS (
            SELECT 1 FROM audits a
            WHERE a.staff_id = s.id
              AND a.task_id = ?
              AND DATE_FORMAT(a.created_at, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')
          )
      `
      await db.execute(monthStrQuery, [
        category_id, subcategory_id, taskId,
        effectiveBranchId || null, effectiveBranchId || null,
        levelsStr, jobRoleId,
        taskId
      ])

      res.status(201).json({ 
        id: taskId,
        category_id, 
        subcategory_id, 
        level: levelsStr, job_role_id: jobRoleId, 
        points, 
        task_details, 
        branch_id: effectiveBranchId, 
        reference_photo 
      })
    } catch (error) {
      console.error('Create task error:', error)
      const mapped = mapDbError(error)
      res.status(mapped.status).json(mapped.body)
    }
  }
)

// Update task
router.put(
  '/:id',
  requirePermission('tasks.edit'),
  uploadPhoto.single('reference_photo'),
  [
    param('id').isInt({ min: 1 }).withMessage('id must be a positive integer'),
    body('category_id').isInt({ min: 1 }).withMessage('category_id is required and must be a positive integer'),
    body('subcategory_id').isInt({ min: 1 }).withMessage('subcategory_id is required and must be a positive integer'),
    body('level').custom((value) => {
      const values = Array.isArray(value) ? value : String(value).split(',').filter(v => v.trim())
      if (values.length === 0) return false
      return values.every(v => {
        const n = parseInt(v)
        return !isNaN(n) && n >= 1
      })
    }).withMessage('level must be an integer of 1 or higher, or a list/array of such integers'),
    body('points').isInt({ min: 0 }).withMessage('points must be a non-negative integer'),
    body('task_details').isString().trim().notEmpty().withMessage('task_details is required'),
  ],
  async (req, res) => {
    const errors = validationResult(req)
    if (!errors.isEmpty()) {
      return res.status(400).json({
        error: 'ValidationError',
        message: 'Invalid request body',
        details: errors.array().map(e => ({ field: e.path, message: e.msg }))
      })
    }

    try {
      const user = getUserFromRequest(req)
      const [tasks] = await db.execute('SELECT id, branch_id, job_role_id FROM tasks WHERE id = ?', [req.params.id])
      if (tasks.length === 0) {
        return res.status(404).json({ error: 'Task not found' })
      }
      const task = tasks[0]
      const isSuperAdmin = user && (Number(user.roleId) === 1 || (user.role && String(user.role).toLowerCase().includes('super admin')) || (Object.prototype.hasOwnProperty.call(user, 'branchId') && user.branchId == null)) // no branch (login token) = Super Admin scope
      
      // Super Admin can only update global tasks (branch_id IS NULL)
      if (isSuperAdmin) {
        if (task.branch_id != null) {
          return res.status(403).json({ error: 'Superadmin can only update Superadmin-created tasks' })
        }
      }

      const { category_id, subcategory_id, level, points, task_details } = req.body

      // Determine levels to process (merge into string)
      let levelsArr = []
      if (Array.isArray(level)) {
        levelsArr = level.map(l => parseInt(l))
      } else if (typeof level === 'string' && level.includes(',')) {
        levelsArr = level.split(',').map(l => parseInt(l.trim())).filter(l => !isNaN(l))
      } else {
        levelsArr = [parseInt(level)]
      }
      levelsArr = [...new Set(levelsArr)].sort((a,b) => a-b)
      const levelsStr = levelsArr.join(',')
      const jobRoleId = req.body.job_role_id !== undefined ? (parseInt(req.body.job_role_id, 10) || null) : (task.job_role_id ?? null)

      const [oldTasks] = await db.execute('SELECT reference_photo FROM tasks WHERE id = ?', [req.params.id])
      const global_reference_photo = oldTasks[0]?.reference_photo || null
      let reference_photo = global_reference_photo

      const isGlobalTask = (task.branch_id === null || task.branch_id === undefined)
      const isEditingByBranch = !isSuperAdmin && user && user.branchId

      if (isEditingByBranch && isGlobalTask) {
        // Check if this branch already has an override for this task
        const [existingOverride] = await db.execute(
          'SELECT id, reference_photo FROM tasks WHERE branch_id = ? AND parent_task_id = ?',
          [user.branchId, req.params.id]
        )

        if (req.file) {
          // If we have an existing override, delete its photo ONLY if it's NOT the same file as the global one
          if (existingOverride.length > 0 && existingOverride[0].reference_photo) {
            const overridePhoto = existingOverride[0].reference_photo
            // CRITICAL: Only delete if the override has its OWN photo file, not sharing the global one
            if (overridePhoto !== global_reference_photo) {
              try {
                const oldPath = path.join(__dirname, '..', overridePhoto)
                if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath)
              } catch (err) {
                console.error('Error deleting old override photo:', err)
              }
            }
          }
          reference_photo = `/uploads/tasks/${req.file.filename}`
        } else if (existingOverride.length > 0) {
          // If no new file uploaded, keep the override's existing photo (don't revert to global)
          reference_photo = existingOverride[0].reference_photo
        }

        if (existingOverride.length > 0) {
          // Update the existing branch override
          const overrideId = existingOverride[0].id
          await db.execute(
            'UPDATE tasks SET category_id = ?, subcategory_id = ?, level = ?, points = ?, task_details = ?, reference_photo = ?, job_role_id = ? WHERE id = ?',
            [category_id, subcategory_id, levelsStr, points, task_details || null, reference_photo, jobRoleId, overrideId]
          )
          // Re-sync audits for the override task
          await db.execute(`
            DELETE FROM audits 
            WHERE task_id = ? 
              AND DATE_FORMAT(created_at, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')
              AND staff_id IN (
                SELECT id FROM staff WHERE (${findInSetLevel('CAST(current_level AS CHAR)', '?')} = 0 OR NOT (job_role_id <=> COALESCE(?, job_role_id)))
              )
          `, [overrideId, levelsStr, jobRoleId])
          const monthStrQuery = `
            INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points, created_at)
            SELECT s.id, ?, ?, ?, 'pending', 0, NOW()
            FROM staff s
            WHERE s.branch_id = ?
              AND ${findInSetLevel('CAST(s.current_level AS CHAR)', '?')} > 0 AND s.job_role_id <=> COALESCE(?, s.job_role_id)
              AND NOT EXISTS (
                SELECT 1 FROM audits a
                WHERE a.staff_id = s.id AND a.task_id = ?
                  AND DATE_FORMAT(a.created_at, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')
              )
          `
          await db.execute(monthStrQuery, [category_id, subcategory_id, overrideId, user.branchId, levelsStr, jobRoleId, overrideId])
          return res.json({ message: 'Task updated successfully (branch override)', level: levelsStr })
        } else {
          // Create a new branch-specific copy of the global task
          const [newTask] = await db.execute(
            'INSERT INTO tasks (category_id, subcategory_id, level, points, task_details, branch_id, reference_photo, parent_task_id, job_role_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [category_id, subcategory_id, levelsStr, points, task_details || null, user.branchId, reference_photo, req.params.id, jobRoleId]
          )
          const newTaskId = newTask.insertId
          // Create audits for the new branch task
          const monthStrQuery = `
            INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points, created_at)
            SELECT s.id, ?, ?, ?, 'pending', 0, NOW()
            FROM staff s
            WHERE s.branch_id = ?
              AND ${findInSetLevel('CAST(s.current_level AS CHAR)', '?')} > 0 AND s.job_role_id <=> COALESCE(?, s.job_role_id)
              AND NOT EXISTS (
                SELECT 1 FROM audits a
                WHERE a.staff_id = s.id AND a.task_id = ?
                  AND DATE_FORMAT(a.created_at, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')
              )
          `
          await db.execute(monthStrQuery, [category_id, subcategory_id, newTaskId, user.branchId, levelsStr, jobRoleId, newTaskId])
          return res.json({ message: 'Task updated successfully (branch override created)', level: levelsStr })
        }
      }

      // Default: update task directly (Super Admin editing own global task, or branch editing own task)
      if (req.file) {
        // Delete old photo if exists
        try {
          if (reference_photo) {
            const oldPath = path.join(__dirname, '..', reference_photo)
            if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath)
          }
        } catch (err) {
          console.error('Error deleting old photo:', err)
        }
        reference_photo = `/uploads/tasks/${req.file.filename}`
      }

      await db.execute(
        'UPDATE tasks SET category_id = ?, subcategory_id = ?, level = ?, points = ?, task_details = ?, reference_photo = ?, job_role_id = ? WHERE id = ?',
        [category_id, subcategory_id, levelsStr, points, task_details || null, reference_photo, jobRoleId, req.params.id]
      )

      // Re-sync audits for current month
      const taskId = req.params.id
      const effectiveBranchId = task.branch_id

      // 1. Delete audits for this task for this month where staff level NO LONGER matches
      await db.execute(`
        DELETE FROM audits 
        WHERE task_id = ? 
          AND DATE_FORMAT(created_at, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')
          AND staff_id IN (
            SELECT id FROM staff WHERE (${findInSetLevel('CAST(current_level AS CHAR)', '?')} = 0 OR NOT (job_role_id <=> COALESCE(?, job_role_id)))
          )
      `, [taskId, levelsStr, jobRoleId])

      // 2. Add missing audits for this task for this month where staff level NOW matches
      const monthStrQuery = `
        INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points, created_at)
        SELECT s.id, ?, ?, ?, 'pending', 0, NOW()
        FROM staff s
        WHERE (? IS NULL OR s.branch_id = ?)
          AND ${findInSetLevel('CAST(s.current_level AS CHAR)', '?')} > 0 AND s.job_role_id <=> COALESCE(?, s.job_role_id)
          AND NOT EXISTS (
            SELECT 1 FROM audits a
            WHERE a.staff_id = s.id
              AND a.task_id = ?
              AND DATE_FORMAT(a.created_at, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')
          )
      `
      await db.execute(monthStrQuery, [
        category_id, subcategory_id, taskId,
        effectiveBranchId || null, effectiveBranchId || null,
        levelsStr, jobRoleId,
        taskId
      ])

      res.json({ message: 'Task updated successfully', level: levelsStr })
    } catch (error) {
      console.error('Update task error:', error)
      const mapped = mapDbError(error)
      res.status(mapped.status).json(mapped.body)
    }
  }
)


// Quick update task level only
router.patch(
  '/:id/level',
  requirePermission('tasks.edit'),
  [
    param('id').isInt({ min: 1 }),
    body('level').custom((value) => {
      const values = Array.isArray(value) ? value : String(value).split(',').filter(v => v.trim())
      if (values.length === 0) return false
      return values.every(v => {
        const n = parseInt(v)
        return !isNaN(n) && n >= 1
      })
    })
  ],
  async (req, res) => {
    try {
      const { id } = req.params;
      const { level } = req.body;
      
      const user = getUserFromRequest(req)
      const [tasks] = await db.execute('SELECT * FROM tasks WHERE id = ?', [id])
      if (tasks.length === 0) return res.status(404).json({ error: 'Task not found' })
      const task = tasks[0]

      const isSuperAdmin = user && (Number(user.roleId) === 1 || (user.role && String(user.role).toLowerCase().includes('super admin')) || (Object.prototype.hasOwnProperty.call(user, 'branchId') && user.branchId == null)) // no branch (login token) = Super Admin scope
      
      // Super Admin can only patch global tasks
      if (isSuperAdmin && task.branch_id !== null && task.branch_id !== undefined) {
        return res.status(403).json({ error: 'Forbidden' })
      }

      let levelsArr = Array.isArray(level) ? level.map(l => parseInt(l)) : String(level).split(',').map(l => parseInt(l.trim())).filter(l => !isNaN(l))
      levelsArr = [...new Set(levelsArr)].sort((a,b) => a-b)
      const levelsStr = levelsArr.join(',')
      const jobRoleId = task.job_role_id ?? null

      const isGlobalTask = (task.branch_id === null || task.branch_id === undefined)
      const isEditingByBranch = !isSuperAdmin && user && user.branchId

      if (isEditingByBranch && isGlobalTask) {
        // Check if branch already has an override for this global task
        const [existingOverride] = await db.execute(
          'SELECT id FROM tasks WHERE branch_id = ? AND parent_task_id = ?',
          [user.branchId, id]
        )
        if (existingOverride.length > 0) {
          // Update existing branch override's level
          const overrideId = existingOverride[0].id
          await db.execute('UPDATE tasks SET level = ? WHERE id = ?', [levelsStr, overrideId])
          // Re-sync audits for the override task
          await db.execute(`
            DELETE FROM audits WHERE task_id = ?
              AND DATE_FORMAT(created_at, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')
              AND staff_id IN (SELECT id FROM staff WHERE (${findInSetLevel('CAST(current_level AS CHAR)', '?')} = 0 OR NOT (job_role_id <=> COALESCE(?, job_role_id))))
          `, [overrideId, levelsStr, jobRoleId])
          const mq = `INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points, created_at)
            SELECT s.id, ?, ?, ?, 'pending', 0, NOW() FROM staff s
            WHERE s.branch_id = ? AND ${findInSetLevel('CAST(s.current_level AS CHAR)', '?')} > 0 AND s.job_role_id <=> COALESCE(?, s.job_role_id)
              AND NOT EXISTS (SELECT 1 FROM audits a WHERE a.staff_id = s.id AND a.task_id = ?
                AND DATE_FORMAT(a.created_at, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m'))`
          await db.execute(mq, [task.category_id, task.subcategory_id, overrideId, user.branchId, levelsStr, jobRoleId, overrideId])
          return res.json({ message: 'Level updated (branch override)', level: levelsStr })
        } else {
          // Create a new branch-specific copy with the new level
          const [newTask] = await db.execute(
            'INSERT INTO tasks (category_id, subcategory_id, level, points, task_details, branch_id, reference_photo, parent_task_id, job_role_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
            [task.category_id, task.subcategory_id, levelsStr, task.points, task.task_details, user.branchId, task.reference_photo, id, jobRoleId]
          )
          const newTaskId = newTask.insertId
          const mq = `INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points, created_at)
            SELECT s.id, ?, ?, ?, 'pending', 0, NOW() FROM staff s
            WHERE s.branch_id = ? AND ${findInSetLevel('CAST(s.current_level AS CHAR)', '?')} > 0 AND s.job_role_id <=> COALESCE(?, s.job_role_id)
              AND NOT EXISTS (SELECT 1 FROM audits a WHERE a.staff_id = s.id AND a.task_id = ?
                AND DATE_FORMAT(a.created_at, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m'))`
          await db.execute(mq, [task.category_id, task.subcategory_id, newTaskId, user.branchId, levelsStr, jobRoleId, newTaskId])
          return res.json({ message: 'Level updated (branch override created)', level: levelsStr })
        }
      }

      // Default: Super Admin or branch editing their own branch task
      await db.execute('UPDATE tasks SET level = ? WHERE id = ?', [levelsStr, id])


      // Re-sync audits
      await db.execute(`
        DELETE FROM audits 
        WHERE task_id = ? 
          AND DATE_FORMAT(created_at, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')
          AND staff_id IN (
            SELECT id FROM staff WHERE (${findInSetLevel('CAST(current_level AS CHAR)', '?')} = 0 OR NOT (job_role_id <=> COALESCE(?, job_role_id)))
          )
      `, [id, levelsStr, jobRoleId])

      const monthStrQuery = `
        INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points, created_at)
        SELECT s.id, ?, ?, ?, 'pending', 0, NOW()
        FROM staff s
        WHERE (? IS NULL OR s.branch_id = ?)
          AND ${findInSetLevel('CAST(s.current_level AS CHAR)', '?')} > 0 AND s.job_role_id <=> COALESCE(?, s.job_role_id)
          AND NOT EXISTS (
            SELECT 1 FROM audits a
            WHERE a.staff_id = s.id
              AND a.task_id = ?
              AND DATE_FORMAT(a.created_at, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')
          )
      `
      await db.execute(monthStrQuery, [
        task.category_id, task.subcategory_id, id,
        task.branch_id || null, task.branch_id || null,
        levelsStr, jobRoleId,
        id
      ])

      res.json({ message: 'Level updated', level: levelsStr })
    } catch (err) {
      console.error(err)
      res.status(500).json({ error: 'Internal server error' })
    }
  }
)

// Delete task (Superadmin: only branch_id NULL; branch: only their branch's tasks)
router.delete('/:id', requirePermission('tasks.delete'), async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    const [tasks] = await db.execute('SELECT id, branch_id FROM tasks WHERE id = ?', [req.params.id])
    if (tasks.length === 0) {
      return res.status(404).json({ error: 'Task not found' })
    }
    const task = tasks[0]
    const isSuperAdmin = user && (Number(user.roleId) === 1 || (user.role && String(user.role).toLowerCase().includes('super admin')) || (Object.prototype.hasOwnProperty.call(user, 'branchId') && user.branchId == null)) // no branch (login token) = Super Admin scope
    if (isSuperAdmin) {
      if (task.branch_id != null) {
        return res.status(403).json({ error: 'Superadmin can only delete Superadmin-created tasks' })
      }
    } else if (user && user.branchId !== undefined && task.branch_id !== user.branchId) {
      return res.status(403).json({ error: 'You can only delete tasks belonging to your branch' })
    }

    await db.execute('DELETE FROM tasks WHERE id = ?', [req.params.id])
    res.json({ message: 'Task deleted successfully' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to delete task' })
  }
})

// Download sample CSV template
router.get('/import/sample', requirePermission('tasks.view'), async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    if (!user) return res.status(401).json({ error: 'Unauthorized' })
    const catScope = getCategoryScope(user)
    const subScope = getSubcategoryScope(user)
    // Strict isolation: only categories/subcategories in user's scope
    const [categories] = await db.execute(
      `SELECT id, name FROM categories WHERE ${catScope.where} ORDER BY id ASC LIMIT 5`,
      catScope.params
    )
    const [subcategories] = await db.execute(
      `SELECT id, name, category_id FROM subcategories WHERE ${subScope.where.replace('s.', 'subcategories.')} ORDER BY id ASC LIMIT 5`,
      subScope.params
    )

    // job_role: role name or id from Roles & Levels (empty = task without a role)
    const [jobRoles] = await db.execute('SELECT name FROM job_roles ORDER BY id ASC LIMIT 1')
    const sampleRole = jobRoles[0] ? `"${String(jobRoles[0].name).replace(/"/g, '""')}"` : ''

    // Create CSV content with UTF-8 BOM for Excel compatibility
    const BOM = '\uFEFF'
    const csvHeader = 'category_id,subcategory_id,job_role,level,points,task_details,reference_photo\n'
    const sampleRows = [
      `${categories[0]?.id || 1},${subcategories.find(s => s.category_id === categories[0]?.id)?.id || 1},${sampleRole},1,10,Sample task description for level 1,uploads/tasks/sample1.jpg`,
      `${categories[0]?.id || 1},${subcategories.find(s => s.category_id === categories[0]?.id)?.id || 1},${sampleRole},2,20,Sample task description for level 2,`,
      `${categories[1]?.id || 2},${subcategories.find(s => s.category_id === categories[1]?.id)?.id || 2},,3,30,Sample task description for level 3 (no job role),`
    ]
    const csvContent = BOM + csvHeader + sampleRows.join('\n')

    res.setHeader('Content-Type', 'text/csv')
    res.setHeader('Content-Disposition', 'attachment; filename="tasks_import_sample.csv"')
    res.send(csvContent)
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to generate sample CSV' })
  }
})

// Import tasks from CSV
router.post('/import', requirePermission('tasks.create'), uploadCSV.single('file'), async (req, res) => {
  try {
    if (!req.file) {
      return res.status(400).json({ error: 'No file uploaded' })
    }

    const user = getUserFromRequest(req)
    const effectiveBranchId = user && user.branchId ? user.branchId : null

    // Parse CSV using csv-parser
    const results = []
    const errors = []
    const parseCSV = () => {
      return new Promise((resolve, reject) => {
        let buffer = req.file.buffer;
        
        // --- DEFINITIVE MULTI-LANGUAGE DECODING ---
        // Strategy: UTF-8 first (handles modern files + mixed French+Arabic together).
        // If UTF-8 has invalid byte sequences, scan the raw buffer for high bytes to
        // determine if it is Arabic (Windows-1256) or Western European (Windows-1252).
        // This avoids jschardet false-detecting Arabic files as "ASCII" which turns
        // all Arabic characters into literal question marks.
        try {
          const iconv = require('iconv-lite');
          
          // 1. Strip BOMs (Excel adds these; without stripping they corrupt the header)
          if (buffer[0] === 0xEF && buffer[1] === 0xBB && buffer[2] === 0xBF) {
            buffer = buffer.slice(3); // UTF-8 BOM
            console.log('[CSV Import] Stripped UTF-8 BOM.');
          } else if (buffer[0] === 0xFF && buffer[1] === 0xFE) {
            buffer = buffer.slice(2); // UTF-16 LE BOM
            console.log('[CSV Import] Stripped UTF-16 LE BOM.');
          } else if (buffer[0] === 0xFE && buffer[1] === 0xFF) {
            buffer = buffer.slice(2); // UTF-16 BE BOM
            console.log('[CSV Import] Stripped UTF-16 BE BOM.');
          }

          // 2. Try UTF-8 first — the ONLY encoding that can hold Arabic + French simultaneously
          const utf8Attempt = buffer.toString('utf8');
          if (!utf8Attempt.includes('\uFFFD')) {
            // Clean UTF-8 — use it directly. Arabic stays Arabic, French stays French.
            console.log('[CSV Import] Encoding: UTF-8 (clean). All characters preserved.');
            buffer = Buffer.from(utf8Attempt, 'utf8');
          } else {
            // UTF-8 failed — file is a legacy ANSI encoding. Scan bytes to decide which one.
            console.log('[CSV Import] UTF-8 failed. Scanning buffer for encoding clues...');
            let hasHighBytes = false;
            let arabicByteCount = 0;
            let westernByteCount = 0;
            for (let i = 0; i < Math.min(buffer.length, 4000); i++) {
              const b = buffer[i];
              if (b > 0x7F) {
                hasHighBytes = true;
                // Arabic letters in Windows-1256: 0xC1–0xDA, 0xC0, 0xDB–0xDF
                if ((b >= 0xC1 && b <= 0xDA) || b === 0xC0 || (b >= 0xDB && b <= 0xDF)) {
                  arabicByteCount++;
                } else if (b >= 0x80 && b <= 0xBF) {
                  // Common high bytes in Windows-1252 (French, German, Spanish, etc.)
                  westernByteCount++;
                }
              }
            }

            let encoding;
            if (!hasHighBytes) {
              encoding = 'utf8'; // Pure ASCII — safe default
            } else if (arabicByteCount > westernByteCount) {
              encoding = 'windows-1256'; // Arabic / Urdu
            } else {
              encoding = 'windows-1252'; // French / Western European
            }

            console.log(`[CSV Import] Byte scan → arabic:${arabicByteCount} western:${westernByteCount} → using ${encoding}`);
            const decoded = iconv.decode(buffer, encoding);
            buffer = Buffer.from(decoded, 'utf8');
          }
        } catch (e) {
          console.warn('[CSV Import] Decoding error, falling back to raw UTF-8:', e.message);
          buffer = Buffer.from(req.file.buffer.toString('utf8'), 'utf8');
        }
        // -------------------------------------------

        // --- Auto-detect separator (WPS often uses ;) ---
        const firstLine = buffer.toString('utf8', 0, 500).split('\n')[0];
        const separator = (firstLine.split(';').length > firstLine.split(',').length) ? ';' : ',';
        console.log(`[CSV Import] Detected separator: "${separator}"`);

        const stream = Readable.from([buffer])
        const rows = []
        let rowNumber = 1

        stream
          .pipe(csv({
            separator: separator,
            skipEmptyLines: true,
            mapHeaders: ({ header }) => header.trim()
          }))
          .on('data', (row) => {
            const trimmedRow = {};
            Object.keys(row).forEach(key => {
              trimmedRow[key] = typeof row[key] === 'string' ? row[key].trim() : row[key];
            });
            rowNumber++
            rows.push({ rowNumber, data: trimmedRow })
          })
          .on('end', () => resolve(rows))
          .on('error', (err) => reject(err))
      })
    }

    const rows = await parseCSV()
    console.log(`[CSV Import] Total rows: ${rows.length}`);
    if (rows.length > 0) {
      console.log('[CSV Import] First Row Fields:', Object.keys(rows[0].data));
      const details = rows[0].data.task_details || rows[0].data.taskDetails || 'N/A';
      console.log('[CSV Import] First Row Sample:', details);
    }

    // Job roles with their level numbers, matched by name (case-insensitive) or id
    const [roleRows] = await db.execute(
      'SELECT r.id, r.name, l.level_number FROM job_roles r LEFT JOIN job_role_levels l ON l.job_role_id = r.id'
    )
    const rolesById = new Map()
    for (const r of roleRows) {
      if (!rolesById.has(r.id)) rolesById.set(r.id, { id: r.id, name: r.name, levels: new Set() })
      if (r.level_number != null) rolesById.get(r.id).levels.add(Number(r.level_number))
    }
    const findJobRole = (value) => {
      const v = String(value).trim()
      if (/^\d+$/.test(v) && rolesById.has(Number(v))) return rolesById.get(Number(v))
      return [...rolesById.values()].find((r) => r.name.trim().toLowerCase() === v.toLowerCase()) || null
    }

    // Process each row
    for (const { rowNumber, data: row } of rows) {
      // Get values (handle both snake_case and camelCase and extra spaces)
      const category_id = row.category_id || row.categoryId || row['category_id']
      const subcategory_id = row.subcategory_id || row.subcategoryId || row['subcategory_id']
      const level = row.level || row['level']
      const points = row.points || row['points']
      
      // Try to find the details column even if it has a trailing quote or weird name
      let task_details = row.task_details || row.taskDetails || row['task_details'];
      if (!task_details) {
         // Fallback: look for ANY key that contains "detail"
         const detailKey = Object.keys(row).find(k => k.toLowerCase().includes('detail'));
         if (detailKey) task_details = row[detailKey];
      }

      const reference_photo = row.reference_photo || row.referencePhoto || null
      const jobRoleRaw = row.job_role || row.jobRole || row.job_role_id || ''

      // Validate required fields
      if (!category_id || !subcategory_id || !level || !points || !task_details) {
        errors.push({ row: rowNumber, error: 'Missing required fields' })
        continue
      }

      // Validate data types
      const categoryIdInt = parseInt(category_id)
      const subcategoryIdInt = parseInt(subcategory_id)
      const pointsInt = parseInt(points)

      if (isNaN(categoryIdInt) || isNaN(subcategoryIdInt) || isNaN(pointsInt)) {
        errors.push({ row: rowNumber, error: 'Invalid data types. category_id, subcategory_id, and points must be numbers' })
        continue
      }

      // Handle multi-level in CSV (e.g. "1,2" or "1")
      let levelsArr = []
      if (typeof level === 'string' && level.includes(',')) {
        levelsArr = level.split(',').map(l => parseInt(l.trim())).filter(l => !isNaN(l))
      } else {
        levelsArr = [parseInt(level)]
      }
      levelsArr = [...new Set(levelsArr)].sort((a,b) => a-b)

      let jobRole = null
      if (String(jobRoleRaw).trim()) {
        jobRole = findJobRole(jobRoleRaw)
        if (!jobRole) {
          errors.push({ row: rowNumber, error: `Job role "${jobRoleRaw}" does not exist` })
          continue
        }
        const missing = levelsArr.filter(l => isNaN(l) || !jobRole.levels.has(l))
        if (levelsArr.length === 0 || missing.length > 0) {
          const available = [...jobRole.levels].sort((a, b) => a - b).join(', ') || 'none'
          errors.push({ row: rowNumber, error: `Level ${missing.join(', ') || level} does not exist in job role "${jobRole.name}" (levels: ${available})` })
          continue
        }
      } else if (levelsArr.length === 0 || levelsArr.some(l => isNaN(l) || l < 1 || l > 6)) {
        errors.push({ row: rowNumber, error: 'Level must be an integer between 1 and 6, or comma-separated list of such integers' })
        continue
      }
      const levelsStr = levelsArr.join(',')

      if (pointsInt < 0) {
        errors.push({ row: rowNumber, error: 'Points must be non-negative' })
        continue
      }

      // Verify category and subcategory exist and are in user's scope (strict isolation)
      try {
        const catScope = getCategoryScope(user)
        const [categoryCheck] = await db.execute(
          `SELECT id FROM categories WHERE id = ? AND (${catScope.where})`,
          [categoryIdInt, ...catScope.params]
        )
        if (categoryCheck.length === 0) {
          errors.push({ row: rowNumber, error: `Category ID ${categoryIdInt} does not exist or is not in your scope` })
          continue
        }

        const subScope = getSubcategoryScope(user)
        const [subcategoryCheck] = await db.execute(
          `SELECT id FROM subcategories WHERE id = ? AND category_id = ? AND (${subScope.where.replace('s.', 'subcategories.')})`,
          [subcategoryIdInt, categoryIdInt, ...subScope.params]
        )
        if (subcategoryCheck.length === 0) {
          errors.push({ row: rowNumber, error: `Subcategory ID ${subcategoryIdInt} does not exist for category ${categoryIdInt} or is not in your scope` })
          continue
        }

        results.push({
          rowNumber,
          category_id: categoryIdInt,
          subcategory_id: subcategoryIdInt,
          level: levelsStr,
          points: pointsInt,
          task_details: task_details.trim(),
          branch_id: effectiveBranchId,
          reference_photo: reference_photo,
          job_role_id: jobRole ? jobRole.id : null
        })
      } catch (dbError) {
        errors.push({ row: rowNumber, error: `Database error: ${dbError.message}` })
      }
    }

    if (errors.length > 0) {
      return res.status(400).json({
        error: 'Validation errors found',
        errors,
        message: `Found ${errors.length} error(s) in the CSV file. Please fix them and try again.`
      })
    }

    if (results.length === 0) {
      return res.status(400).json({ error: 'No valid tasks found in CSV file' })
    }

    // Insert tasks
    let successCount = 0
    let failCount = 0
    const insertErrors = []

    for (const task of results) {
      try {
        const [result] = await db.query(
          'INSERT INTO tasks (category_id, subcategory_id, level, points, task_details, branch_id, reference_photo, job_role_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
          [task.category_id, task.subcategory_id, task.level, task.points, task.task_details, task.branch_id, task.reference_photo, task.job_role_id]
        )

        const insertedId = result.insertId;

        // --- STRICT VERIFICATION CHECK ---
        const [verifyRows] = await db.query('SELECT task_details FROM tasks WHERE id = ?', [insertedId]);
        if (verifyRows.length > 0) {
          const dbData = verifyRows[0].task_details;
          if (dbData !== task.task_details) {
            console.error(`[Data Mismatch] ID ${insertedId}: DB has "${dbData}", File had "${task.task_details}"`);
            errors.push({ row: task.rowNumber, error: `Data integrity check failed: Character mismatch in database.` });
            continue; // Skip further processing for this broken row
          }
        }
        // ---------------------------------

        // Auto-create pending audits for multi-level task
        const monthStrQuery = `
          INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points, created_at)
          SELECT s.id, ?, ?, ?, 'pending', 0, NOW()
          FROM staff s
          WHERE (? IS NULL OR s.branch_id = ?)
            AND ${findInSetLevel('CAST(s.current_level AS CHAR)', '?')} > 0 AND s.job_role_id <=> COALESCE(?, s.job_role_id)
            AND NOT EXISTS (
              SELECT 1 FROM audits a
              WHERE a.staff_id = s.id
                AND a.task_id = ?
                AND DATE_FORMAT(a.created_at, '%Y-%m') = DATE_FORMAT(CURDATE(), '%Y-%m')
            )
        `
        await db.execute(monthStrQuery, [
          task.category_id, task.subcategory_id, insertedId,
          task.branch_id || null, task.branch_id || null,
          task.level, task.job_role_id,
          insertedId
        ])

        successCount++
      } catch (error) {
        failCount++
        insertErrors.push({
          task: task.task_details,
          error: error.message
        })
        console.error('Error inserting task:', error)
      }
    }

    res.json({
      message: `Import completed: ${successCount} tasks imported successfully${failCount > 0 ? `, ${failCount} failed` : ''}`,
      successCount,
      failCount,
      errors: insertErrors.length > 0 ? insertErrors : undefined
    })
  } catch (error) {
    console.error('Import error:', error)
    res.status(500).json({ error: 'Failed to import tasks', details: error.message })
  }
})

module.exports = router

