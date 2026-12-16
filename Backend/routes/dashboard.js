const express = require('express')
const router = express.Router()
const db = require('../config/database')
const jwt = require('jsonwebtoken')
const { getBranchId, getCategoryScope } = require('../utils/categoryScope')
const { buildMonthlyReportRows } = require('./reports')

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

// Get dashboard stats (Super Admin: only staff/tasks/audits with branch_id IS NULL; branch user: only their branch)
router.get('/stats', async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    const rawBranchId = getBranchId(user)
    const isSuperAdmin = rawBranchId == null || Number(rawBranchId) === 0
    const effectiveBranchId = isSuperAdmin ? null : rawBranchId

    const staffWhere = effectiveBranchId != null ? 'WHERE branch_id = ?' : 'WHERE branch_id IS NULL'
    const tasksWhere = effectiveBranchId != null ? 'WHERE (branch_id IS NULL OR branch_id = ?)' : 'WHERE branch_id IS NULL'
    const auditsStaffWhere = effectiveBranchId != null ? 'AND s.branch_id = ?' : 'AND s.branch_id IS NULL'
    const pointsWhere = effectiveBranchId != null ? 'WHERE branch_id = ?' : 'WHERE branch_id IS NULL'
    // Branch admin sees only their branch count (1); Super Admin sees all branches
    const branchesSubquery = effectiveBranchId != null
      ? '(SELECT COUNT(*) FROM branches WHERE id = ?)'
      : '(SELECT COUNT(*) FROM branches)'

    let query = `
      SELECT 
        (SELECT COUNT(*) FROM staff ${staffWhere}) as total_staff,
        (SELECT COUNT(*) FROM tasks ${tasksWhere}) as total_tasks,
        (SELECT COUNT(*) FROM audits a 
           JOIN staff s ON s.id = a.staff_id 
           WHERE a.status = 'completed' ${auditsStaffWhere}) as completed_audits,
        ${branchesSubquery} as total_branches,
        (SELECT COALESCE(SUM(total_points), 0) FROM staff ${pointsWhere}) as total_points
    `
    const params = []
    if (effectiveBranchId != null) {
      params.push(effectiveBranchId, effectiveBranchId, effectiveBranchId, effectiveBranchId, effectiveBranchId)
    }
    const [stats] = await db.execute(query, params)

    // Audit points earned this month: same numbers as the Monthly Reports page
    // (each staff member's level audit points × completed / task pool)
    let auditPointsThisMonth = 0
    try {
      const now = new Date()
      const month = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`
      const rows = await buildMonthlyReportRows(user, {
        month,
        level: undefined,
        effectiveBranchId,
        isSuperAdmin,
        effectiveShopId: null,
        effectiveCategoryId: null,
        effectiveStartDate: null,
        effectiveEndDate: null
      })
      auditPointsThisMonth = rows.reduce((sum, r) => sum + Number(r.bonus_increment ?? r.bonus_earned ?? 0), 0)
    } catch (pointsErr) {
      console.error('Dashboard audit points failed:', pointsErr.message)
    }

    res.json({ ...stats[0], audit_points_this_month: Number(auditPointsThisMonth.toFixed(2)) })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch dashboard stats' })
  }
})

// Get monthly performance (Super Admin: staff branch_id IS NULL; branch user: their branch)
router.get('/monthly-performance', async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    const rawBranchId = getBranchId(user)
    const isSuperAdmin = rawBranchId == null || Number(rawBranchId) === 0
    const effectiveBranchId = isSuperAdmin ? null : rawBranchId
    const staffCondition = effectiveBranchId != null ? 'AND s.branch_id = ?' : 'AND s.branch_id IS NULL'
    let query = `
      SELECT 
        DATE_FORMAT(a.completed_at, '%Y-%m') as month,
        COUNT(*) as audits,
        SUM(a.earned_points) as points
      FROM audits a
      JOIN staff s ON s.id = a.staff_id
      WHERE a.status = 'completed' 
        AND a.completed_at >= DATE_SUB(NOW(), INTERVAL 6 MONTH)
        ${staffCondition}
      GROUP BY DATE_FORMAT(a.completed_at, '%Y-%m')
      ORDER BY month ASC
    `
    const params = effectiveBranchId != null ? [effectiveBranchId] : []
    const [data] = await db.execute(query, params)
    res.json(data)
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch monthly performance' })
  }
})

// Get category distribution (only categories in scope + only audits for staff in scope)
router.get('/category-distribution', async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    if (!user) return res.status(401).json({ error: 'Unauthorized' })
    const scope = getCategoryScope(user)
    const rawBranchId = getBranchId(user)
    const isSuperAdmin = rawBranchId == null || Number(rawBranchId) === 0
    const catWhere = 'c.' + scope.where
    const staffJoinCondition = isSuperAdmin ? 'AND s.branch_id IS NULL' : 'AND s.branch_id = ?'
    const query = `
      SELECT 
        c.name,
        COUNT(s.id) as count,
        c.weight as value
      FROM categories c
      LEFT JOIN audits a ON a.category_id = c.id AND a.status = 'completed'
      LEFT JOIN staff s ON s.id = a.staff_id ${staffJoinCondition}
      WHERE ${catWhere}
      GROUP BY c.id, c.name, c.weight
      ORDER BY count DESC
    `
    const params = isSuperAdmin ? scope.params : [...scope.params, rawBranchId]
    const [data] = await db.execute(query, params)
    res.json(data)
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch category distribution' })
  }
})

// Get branch performance (Super Admin: all branches; branch user: only their branch)
router.get('/branch-performance', async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    const rawBranchId = getBranchId(user)
    const isSuperAdmin = rawBranchId == null || Number(rawBranchId) === 0
    const effectiveBranchId = isSuperAdmin ? null : rawBranchId
    let query = `
      SELECT 
        b.name,
        (SELECT COUNT(*) FROM audits a 
         JOIN staff s ON a.staff_id = s.id 
         WHERE s.branch_id = b.id AND a.status = 'completed') * 100.0 / 
        NULLIF((SELECT COUNT(*) FROM audits a 
                JOIN staff s ON a.staff_id = s.id 
                WHERE s.branch_id = b.id), 0) as performance
      FROM branches b
      ${effectiveBranchId != null ? 'WHERE b.id = ?' : ''}
      ORDER BY performance DESC
    `
    const params = effectiveBranchId != null ? [effectiveBranchId] : []
    const [data] = await db.execute(query, params)
    res.json(data)
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch branch performance' })
  }
})

module.exports = router

