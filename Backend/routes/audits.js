const express = require('express')
const router = express.Router()
const db = require('../config/database')
const { requirePermission } = require('../middleware/permissionMiddleware')
const path = require('path')
const fs = require('fs')
const { findInSetLevel } = require('../utils/sqlCollateLevel')
const {
  getAuditDayOpen,
  ensureAuditSessionForDate,
  assertAuditChangeAllowed,
  reopenDayWithNewSession,
  enrichAuditRowWithDayStatus,
  formatAuditDate
} = require('../utils/auditDayStatus')
const multer = require('multer')

// Configure multer for audit photos (disk storage)
const auditStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = 'uploads/audits'
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true })
    cb(null, dir)
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1e9)
    cb(null, 'audit-' + uniqueSuffix + path.extname(file.originalname))
  }
})

/** Resolve YYYY-MM scope from the selected calendar date (source of truth for auditing). */
function resolveMonthScope(date, month) {
  if (date) {
    const dateStr = String(date).trim()
    if (/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
      return dateStr.substring(0, 7)
    }
  }
  if (month && /^\d{4}-\d{2}$/.test(String(month).trim())) {
    return String(month).trim()
  }
  return null
}

/** Audit row belongs to the requested month (never show future/previous month rows). */
function auditRowMonthKey(row) {
  if (!row) return null
  const raw = row.audit_date ?? row.created_at
  if (!raw) return null
  const str = String(raw).trim()
  if (/^\d{4}-\d{2}/.test(str)) return str.substring(0, 7)
  return null
}

function stripAuditRowToPending(row) {
  return {
    ...row,
    id: null,
    status: 'pending',
    raw_status: 'pending',
    earned_points: 0,
    completed_at: null,
    audit_photo: null,
    audited_by_user_id: null,
    audited_by_username: null,
    last_audited_at: null,
    raw_last_audited_at: null,
    raw_audited_by_user_id: null,
    previous_status: null,
    audit_touched: false,
    audit_locked: false,
    locked_session_id: null
  }
}

function monthKeyFromDateStr(dateStr) {
  const s = String(dateStr || '').trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s.substring(0, 7)
  if (/^\d{4}-\d{2}$/.test(s)) return s
  return null
}

/** Find existing audit rows for staff+task scoped to the same calendar month as auditDateStr. */
function buildExistingAuditScopeSql(auditDateStr, anchorId, staffId, taskId) {
  const auditMonth = monthKeyFromDateStr(auditDateStr)
  const anchor =
    anchorId != null && Number.isFinite(Number(anchorId)) && Number(anchorId) > 0
      ? Number(anchorId)
      : null

  if (!auditMonth) {
    let sql = "DATE_FORMAT(COALESCE(audit_date, created_at), '%Y-%m-%d') = ?"
    const params = [auditDateStr]
    if (anchor != null) {
      sql += ' OR id = ?'
      params.push(anchor)
    }
    return { sql, params }
  }

  let sql = "DATE_FORMAT(COALESCE(audit_date, created_at), '%Y-%m') = ?"
  const params = [auditMonth]
  if (anchor != null) {
    sql += ' OR id = ?'
    params.push(anchor)
  } else {
    sql += ` OR id = (
      SELECT a2.id FROM audits a2
      WHERE a2.staff_id = ? AND a2.task_id = ?
        AND DATE_FORMAT(COALESCE(a2.audit_date, a2.created_at), '%Y-%m') = ?
      ORDER BY a2.id DESC LIMIT 1
    )`
    params.push(staffId, taskId, auditMonth)
  }
  return { sql, params }
}

/** Exact calendar-day scope for rate-all updates (matches GET /audits?date=). */
function buildRateAllAuditScopeSql(auditDateStr, anchorId, staffId, anchorStaffId) {
  let sql = "DATE_FORMAT(COALESCE(audit_date, created_at), '%Y-%m-%d') = ?"
  const params = [auditDateStr]
  const anchor =
    anchorId != null && Number.isFinite(Number(anchorId)) && Number(anchorId) > 0
      ? Number(anchorId)
      : null
  if (anchor != null && Number(staffId) === Number(anchorStaffId)) {
    sql += ' OR id = ?'
    params.push(anchor)
  }
  return { sql, params }
}

/** Resolve shop for rate-all: body → audit row → staff/category shop overlap. */
async function resolveShopIdForRateAll(executor, { shopIdFromBody, audit, categoryId }) {
  if (shopIdFromBody != null) {
    const raw = String(shopIdFromBody).trim().toLowerCase()
    if (raw === 'all') {
      return { shopId: null, allShops: true }
    }
    if (raw !== '') {
      const n = parseInt(raw, 10)
      if (Number.isFinite(n) && n > 0) return { shopId: n, allShops: false }
    }
  }
  const auditShop = parseInt(audit?.shop_id, 10)
  if (Number.isFinite(auditShop) && auditShop > 0) return { shopId: auditShop, allShops: false }

  const staffId = audit?.staff_id
  let staffShopIds = []
  if (staffId) {
    const [ssRows] = await executor.execute(
      'SELECT shop_id FROM staff_shops WHERE staff_id = ? ORDER BY shop_id ASC',
      [staffId]
    )
    staffShopIds = ssRows.map((r) => Number(r.shop_id)).filter((n) => Number.isFinite(n) && n > 0)
  }

  let categoryShopIds = []
  if (categoryId) {
    try {
      const [csRows] = await executor.execute(
        'SELECT shop_id FROM category_shops WHERE category_id = ? ORDER BY shop_id ASC',
        [categoryId]
      )
      categoryShopIds = csRows.map((r) => Number(r.shop_id)).filter((n) => Number.isFinite(n) && n > 0)
    } catch (_) {
      /* category_shops table may not exist in older DBs */
    }
  }

  if (staffShopIds.length && categoryShopIds.length) {
    const overlap = staffShopIds.filter((id) => categoryShopIds.includes(id))
    if (overlap.length >= 1) return { shopId: overlap[0], allShops: false }
  }
  if (staffShopIds.length) return { shopId: staffShopIds[0], allShops: false }
  if (categoryShopIds.length >= 1) return { shopId: categoryShopIds[0], allShops: false }
  return { shopId: null, allShops: false }
}

/**
 * shop_id that may be written on a staff member's audit row: the requested shop only if the
 * staff is assigned to it in `staff_shops` (or has no shop assignments at all); otherwise null,
 * so UPDATEs (`shop_id = COALESCE(?, shop_id, <staff's first assigned shop>)`) keep the row's
 * existing shop, and a row that has no shop yet gets the staff's first assigned shop.
 */
async function shopIdForStaff(executor, staffId, shopId) {
  const sid = parseInt(shopId, 10)
  if (!Number.isFinite(sid) || sid <= 0) return null
  const [rows] = await executor.execute('SELECT shop_id FROM staff_shops WHERE staff_id = ?', [staffId])
  if (rows.length === 0) return sid
  return rows.some((r) => Number(r.shop_id) === sid) ? sid : null
}

/** shop_id for a NEW audit row: shopIdForStaff, else the staff's first assigned shop (never empty when the staff has shops). */
async function insertShopIdForStaff(executor, staffId, shopId) {
  const sid = await shopIdForStaff(executor, staffId, shopId)
  if (sid != null) return sid
  const [rows] = await executor.execute('SELECT MIN(shop_id) AS shop_id FROM staff_shops WHERE staff_id = ?', [staffId])
  const first = Number(rows[0]?.shop_id)
  return Number.isFinite(first) && first > 0 ? first : null
}

/** Include staff who already have an audit row for this task on this calendar day. */
async function mergeStaffWithTaskAuditPeers(executor, staffById, taskId, auditDateStr) {
  const [peerRows] = await executor.execute(
    `SELECT DISTINCT staff_id AS id FROM audits
     WHERE task_id = ?
       AND DATE_FORMAT(COALESCE(audit_date, created_at), '%Y-%m-%d') = ?`,
    [taskId, auditDateStr]
  )
  for (const r of peerRows) {
    const id = Number(r.id)
    if (Number.isFinite(id) && id > 0) staffById.set(id, { id })
  }
}

/** All active staff ids (rate-all "all shops" uses every employee, not only staff_shops links). */
async function loadAllActiveStaffIds(executor) {
  try {
    const [rows] = await executor.execute(
      'SELECT id FROM staff WHERE COALESCE(is_active, 1) = 1 ORDER BY id ASC'
    )
    return rows.map((r) => Number(r.id)).filter((n) => Number.isFinite(n) && n > 0)
  } catch (e) {
    if (e.code === 'ER_BAD_FIELD_ERROR' && String(e.message || '').includes('is_active')) {
      const [rows] = await executor.execute('SELECT id FROM staff ORDER BY id ASC')
      return rows.map((r) => Number(r.id)).filter((n) => Number.isFinite(n) && n > 0)
    }
    throw e
  }
}

/** Join the most recent audit per task before auditDay (YYYY-MM-DD) within the same month. */
function previousAuditJoinSql() {
  return `
    LEFT JOIN (
      SELECT
        task_id,
        CAST(SUBSTRING_INDEX(
          GROUP_CONCAT(
            id ORDER BY
              COALESCE(audit_date, DATE(COALESCE(completed_at, created_at))) DESC,
              COALESCE(last_audited_at, completed_at, created_at) DESC,
              id DESC
          ),
          ',', 1
        ) AS UNSIGNED) AS previous_audit_id
      FROM audits
      WHERE staff_id = ?
        AND DATE_FORMAT(COALESCE(audit_date, created_at), '%Y-%m') = ?
        AND DATE_FORMAT(COALESCE(audit_date, created_at), '%Y-%m-%d') < ?
      GROUP BY task_id
    ) prev_audits ON prev_audits.task_id = t.id
    LEFT JOIN audits prev ON prev.id = prev_audits.previous_audit_id
  `
}

/** True when today's row has not been touched yet and we should display prior audit details. */
const INHERITS_PREVIOUS_DISPLAY_SQL = `
  (
    a.id IS NOT NULL
    AND a.last_audited_at IS NULL
    AND a.audited_by_user_id IS NULL
    AND prev.id IS NOT NULL
  ) OR (
    a.id IS NULL AND prev.id IS NOT NULL
  )
`

const EFFECTIVE_AUDIT_STATUS_SQL = `
  CASE
    WHEN a.id IS NOT NULL AND (a.last_audited_at IS NOT NULL OR a.audited_by_user_id IS NOT NULL)
      THEN COALESCE(a.status, 'pending')
    WHEN prev.id IS NOT NULL
      THEN CASE
        WHEN COALESCE(a.status, 'pending') != 'pending' THEN COALESCE(a.status, 'pending')
        ELSE COALESCE(prev.status, 'pending')
      END
    ELSE COALESCE(a.status, 'pending')
  END
`

const uploadAuditPhoto = multer({
  storage: auditStorage,
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.mimetype.startsWith('image/')) {
      cb(null, true)
    } else {
      cb(new Error('Only images are allowed'), false)
    }
  }
})

/**
 * Multer reads the request body stream. For JSON bodies (axios default), running
 * `single('audit_photo')` can leave req.body empty so task_id / status never arrive.
 * Only run multer when the client actually sends multipart/form-data.
 */
function optionalAuditPhotoUpload(req, res, next) {
  const ct = String(req.headers['content-type'] || '').toLowerCase()
  if (ct.includes('multipart/form-data')) {
    return uploadAuditPhoto.single('audit_photo')(req, res, next)
  }
  next()
}

// Helper function to check and award bonuses automatically
async function checkAndAwardBonuses(staffId) {
  try {
    const [staff] = await db.execute('SELECT total_points FROM staff WHERE id = ?', [staffId])
    if (staff.length === 0) return

    const totalPoints = staff[0].total_points
    const [bonuses] = await db.execute('SELECT * FROM bonuses ORDER BY points_required ASC')

    for (const bonus of bonuses) {
      // Check if staff has enough points and hasn't earned this bonus yet
      const [existing] = await db.execute(
        'SELECT * FROM earned_bonuses WHERE staff_id = ? AND bonus_id = ?',
        [staffId, bonus.id]
      )

      if (totalPoints >= bonus.points_required && existing.length === 0) {
        await db.execute(
          'INSERT INTO earned_bonuses (staff_id, bonus_id, points_at_earning) VALUES (?, ?, ?)',
          [staffId, bonus.id, totalPoints]
        )
      }
    }
  } catch (error) {
    console.error('Error auto-awarding bonuses:', error)
    // Don't throw - bonus awarding shouldn't break audit updates
  }
}

/**
 * Set a task's audits to status for every staff member in the shop whose level matches the task's level list
 * (same behavior as POST /audits/complete-for-shop).
 */
async function completeAuditsForShopTask({
  user,
  auditDateStr,
  auditDate,
  shopId,
  categoryId,
  taskId,
  status,
  finalAuditPhoto,
  /** Staff who must be processed even if missing from staff_shops (e.g. auditor completing their own row). */
  alwaysIncludeStaffIds = [],
  /** When set with includeBranchAuditPeers, also include staff who already have an audit for this task on this day in the same branch (Rate all categories only). */
  branchScopeStaffId = null,
  /** Only true for categories with "Rate all employees"; otherwise do not expand to branch-wide audit peers. */
  includeBranchAuditPeers = false,
  /**
   * When set (e.g. PUT /audits/:id), always include this audit row in the batch for that staff/task
   * even if its calendar day does not match auditDateStr.
   * When null (e.g. POST /complete-for-shop), each staff uses: day match OR latest audit id for staff+task.
   */
  anchorAuditId = null
}) {
  let statusNorm = String(status || '').trim().toLowerCase()
  if (statusNorm === 'incomplete') statusNorm = 'pending'
  if (statusNorm !== 'completed' && statusNorm !== 'pending') statusNorm = 'pending'
  const isCompleted = statusNorm === 'completed'
  const anchorId =
    anchorAuditId != null && Number.isFinite(Number(anchorAuditId)) && Number(anchorAuditId) > 0
      ? Number(anchorAuditId)
      : null

  const [tasks] = await db.execute(
    'SELECT points, level, category_id, subcategory_id, job_role_id FROM tasks WHERE id = ?',
    [taskId]
  )
  if (tasks.length === 0) {
    const err = new Error('Task not found')
    err.statusCode = 404
    throw err
  }
  const taskRow = tasks[0]
  const taskPoints = Number(taskRow.points || 0)
  const levelStr = String(taskRow.level ?? '1').replace(/\s+/g, '')
  const taskJobRoleId = taskRow.job_role_id ?? null
  const insertCategoryId = Number(taskRow.category_id || categoryId)
  const insertSubcategoryId = Number(taskRow.subcategory_id)
  /** Calendar day for DB writes — avoids UTC/local shifts from `new Date('YYYY-MM-DD')`. */
  const createdAtSql = `${auditDateStr} 00:00:00`
  if (!Number.isFinite(insertSubcategoryId) || insertSubcategoryId <= 0) {
    const err = new Error('Task has no valid subcategory_id')
    err.statusCode = 400
    throw err
  }

  const [shopStaffRows] = await db.execute(
    `SELECT s.id
     FROM staff s
     INNER JOIN staff_shops ss ON s.id = ss.staff_id
     WHERE ss.shop_id = ? AND ${findInSetLevel('CAST(s.current_level AS CHAR)', '?')} > 0 AND s.job_role_id <=> COALESCE(?, s.job_role_id)`,
    [shopId, levelStr, taskJobRoleId]
  )

  const staffById = new Map()
  for (const r of shopStaffRows) {
    staffById.set(Number(r.id), { id: Number(r.id) })
  }

  const extras = (alwaysIncludeStaffIds || [])
    .map((x) => Number(x))
    .filter((n) => Number.isFinite(n) && n > 0)
  for (const sid of extras) {
    if (staffById.has(sid)) continue
    // Always include explicitly requested staff (e.g. auditor completing from GET list).
    // GET /audits does not filter tasks by staff level; level-only shop query could otherwise
    // drop everyone and return updated: 0 while the UI still shows the task row.
    staffById.set(sid, { id: sid })
  }

  const branchAnchor = branchScopeStaffId != null ? parseInt(branchScopeStaffId, 10) : NaN
  const auditMonthKey = monthKeyFromDateStr(auditDateStr)
  if (includeBranchAuditPeers && Number.isFinite(branchAnchor) && branchAnchor > 0) {
    const peerParams = auditMonthKey
      ? [taskId, auditMonthKey, levelStr, taskJobRoleId, branchAnchor]
      : [taskId, auditDateStr, levelStr, taskJobRoleId, branchAnchor]
    const peerDateFilter = auditMonthKey
      ? "DATE_FORMAT(COALESCE(a.audit_date, a.created_at), '%Y-%m') = ?"
      : "DATE_FORMAT(COALESCE(a.audit_date, a.created_at), '%Y-%m-%d') = ?"
    const [auditPeerRows] = await db.execute(
      `SELECT DISTINCT a.staff_id AS id
       FROM audits a
       INNER JOIN staff s ON s.id = a.staff_id
       WHERE a.task_id = ?
         AND ${peerDateFilter}
         AND ${findInSetLevel('CAST(s.current_level AS CHAR)', '?')} > 0
         AND s.job_role_id <=> COALESCE(?, s.job_role_id)
         AND s.branch_id <=> (SELECT s2.branch_id FROM staff s2 WHERE s2.id = ? LIMIT 1)
         AND EXISTS (SELECT 1 FROM staff_shops ss WHERE ss.staff_id = s.id AND ss.shop_id = ?)`,
      [...peerParams, shopId]
    )
    for (const r of auditPeerRows) {
      const id = Number(r.id)
      if (Number.isFinite(id) && id > 0) staffById.set(id, { id })
    }
  }

  const staffToProcess = Array.from(staffById.values())
  if (staffToProcess.length === 0) {
    return { updated: 0, audit_photo: finalAuditPhoto }
  }

  let updatedCount = 0

  for (const row of staffToProcess) {
    const staffId = row.id
    const staffShopId = await shopIdForStaff(db, staffId, shopId)
    const { sql: scopeSql, params: scopeParams } = buildExistingAuditScopeSql(
      auditDateStr,
      anchorId,
      staffId,
      taskId
    )
    const [existingAll] = await db.execute(
      `SELECT id, status, earned_points, locked_session_id FROM audits
       WHERE staff_id = ? AND task_id = ?
       AND (${scopeSql})
       ORDER BY id ASC`,
      [staffId, taskId, ...scopeParams]
    )
    // Lines audited in a closed session are locked: leave them (and this staff) unchanged
    const existingList = existingAll.filter((r) => r.locked_session_id == null)
    if (existingAll.length > 0 && existingList.length === 0) continue
    await reopenDayWithNewSession(staffId, auditDateStr, user.id)

    if (existingList.length > 0) {
      const hadAnyCompleted = existingList.some(
        (r) => String(r.status || '').toLowerCase() === 'completed'
      )
      const hadAnyPending = existingList.some(
        (r) => String(r.status || '').toLowerCase() !== 'completed'
      )

      for (const auditRow of existingList) {
        const wasThis = String(auditRow.status || '').toLowerCase() === 'completed'

        await db.execute(
          'UPDATE audits SET status = ?, earned_points = ?, completed_at = ?, reviewed_at = ?, audited_by_user_id = ?, last_audited_at = ?, audit_photo = IFNULL(?, audit_photo), shop_id = COALESCE(?, shop_id, (SELECT MIN(ssf.shop_id) FROM staff_shops ssf WHERE ssf.staff_id = audits.staff_id)), audit_date = ? WHERE id = ?',
          [
            statusNorm,
            isCompleted ? taskPoints : 0,
            isCompleted ? createdAtSql : null,
            new Date(),
            user.id,
            new Date(),
            finalAuditPhoto,
            staffShopId,
            auditDateStr,
            auditRow.id
          ]
        )

        await db.execute(
          `INSERT INTO audit_logs (audit_id, staff_id, task_id, category_id, old_status, new_status, audited_by_user_id, audit_date)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [auditRow.id, staffId, taskId, insertCategoryId, auditRow.status, statusNorm, user.id, auditDateStr]
        )
        updatedCount++
      }

      if (isCompleted && hadAnyPending && !hadAnyCompleted) {
        await db.execute('UPDATE staff SET total_points = total_points + ? WHERE id = ?', [taskPoints, staffId])
        await checkAndAwardBonuses(staffId)
      } else if (!isCompleted && hadAnyCompleted) {
        await db.execute('UPDATE staff SET total_points = total_points - ? WHERE id = ?', [taskPoints, staffId])
      }
    } else {
      const [result] = await db.execute(
        'INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points, created_at, completed_at, reviewed_at, audited_by_user_id, last_audited_at, audit_photo, shop_id, audit_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
        [
          staffId,
          insertCategoryId,
          insertSubcategoryId,
          taskId,
          statusNorm,
          isCompleted ? taskPoints : 0,
          createdAtSql,
          isCompleted ? createdAtSql : null,
          new Date(),
          user.id,
          new Date(),
          finalAuditPhoto,
          staffShopId ?? (await insertShopIdForStaff(db, staffId, shopId)),
          auditDateStr
        ]
      )

      if (isCompleted) {
        await db.execute('UPDATE staff SET total_points = total_points + ? WHERE id = ?', [taskPoints, staffId])
        await checkAndAwardBonuses(staffId)
      }

      await db.execute(
        `INSERT INTO audit_logs (audit_id, staff_id, task_id, category_id, old_status, new_status, audited_by_user_id, audit_date)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [result.insertId, staffId, taskId, insertCategoryId, null, statusNorm, user.id, auditDateStr]
      )
      updatedCount++
    }
  }

  return { updated: updatedCount, audit_photo: finalAuditPhoto }
}

/**
 * Mark/revert an audit for a "rate all employees" category.
 *
 * Applies the same status to every staff member in the shop (all levels). When no shop is
 * resolved, uses all staff who share a shop with the anchor staff. One audit row per staff
 * per calendar day is updated or inserted so GET /audits?date= stays in sync.
 *
 * Points and bonuses are awarded (or revoked) per staff.
 */
async function completeAuditsForRateAllTask({
  user,
  auditDateStr,
  categoryId,
  taskId,
  status,
  finalAuditPhoto,
  /**
   * When set, limits the rate-all fan-out to staff members linked to this shop in
   * `staff_shops`. Also stamped on inserted/updated rows that don't already have one.
   */
  shopId = null,
  /** When true, update staff across every shop linked to the category (or all shops). */
  allShops = false,
  /** Staff id on the anchor audit row (PUT /audits/:id). */
  anchorStaffId = null,
  /** Staff who must be processed even if missing from the shop query (e.g. the audited staff). */
  alwaysIncludeStaffIds = [],
  /**
   * When set (e.g. PUT /audits/:id), always include this audit row in the batch for that staff/task
   * even if its calendar day does not match auditDateStr.
   */
  anchorAuditId = null
}) {
  let statusNorm = String(status || '').trim().toLowerCase()
  if (statusNorm === 'incomplete') statusNorm = 'pending'
  if (statusNorm !== 'completed' && statusNorm !== 'pending') statusNorm = 'pending'
  const isCompleted = statusNorm === 'completed'
  const anchorId =
    anchorAuditId != null && Number.isFinite(Number(anchorAuditId)) && Number(anchorAuditId) > 0
      ? Number(anchorAuditId)
      : null

  const [tasks] = await db.execute(
    'SELECT points, level, category_id, subcategory_id FROM tasks WHERE id = ?',
    [taskId]
  )
  if (tasks.length === 0) {
    const err = new Error('Task not found')
    err.statusCode = 404
    throw err
  }
  const taskRow = tasks[0]
  const taskPoints = Number(taskRow.points || 0)
  const insertCategoryId = Number(taskRow.category_id || categoryId)
  const insertSubcategoryId = Number(taskRow.subcategory_id)
  const createdAtSql = `${auditDateStr} 00:00:00`
  if (!Number.isFinite(insertSubcategoryId) || insertSubcategoryId <= 0) {
    const err = new Error('Task has no valid subcategory_id')
    err.statusCode = 400
    throw err
  }

  const shopScopeId =
    shopId != null && Number.isFinite(Number(shopId)) && Number(shopId) > 0 ? Number(shopId) : null
  const anchorStaff =
    anchorStaffId != null && Number.isFinite(Number(anchorStaffId)) && Number(anchorStaffId) > 0
      ? Number(anchorStaffId)
      : null

  // Rate-all = every staff member in the shop (all levels). allShops = every active employee
  // system-wide, plus anyone who already has an audit row for this task/day.
  const staffById = new Map()
  if (allShops) {
    const allActiveIds = await loadAllActiveStaffIds(db)
    for (const id of allActiveIds) {
      staffById.set(id, { id })
    }
  } else if (shopScopeId != null) {
    const [shopStaffRows] = await db.execute(
      `SELECT DISTINCT s.id FROM staff s
       INNER JOIN staff_shops ss ON ss.staff_id = s.id
       WHERE ss.shop_id = ?`,
      [shopScopeId]
    )
    for (const r of shopStaffRows) {
      staffById.set(Number(r.id), { id: Number(r.id) })
    }
  } else if (anchorStaff != null) {
    const [peerRows] = await db.execute(
      `SELECT DISTINCT s.id FROM staff s
       INNER JOIN staff_shops ss ON ss.staff_id = s.id
       WHERE ss.shop_id IN (
         SELECT shop_id FROM staff_shops WHERE staff_id = ?
       )`,
      [anchorStaff]
    )
    for (const r of peerRows) {
      staffById.set(Number(r.id), { id: Number(r.id) })
    }
  }

  // With a shop scope, peers from other shops must not be pulled in (they would be re-stamped to this shop).
  if (shopScopeId == null) {
    await mergeStaffWithTaskAuditPeers(db, staffById, taskId, auditDateStr)
  }

  const extras = (alwaysIncludeStaffIds || [])
    .map((x) => Number(x))
    .filter((n) => Number.isFinite(n) && n > 0)
  for (const sid of extras) {
    if (!staffById.has(sid)) staffById.set(sid, { id: sid })
  }

  const staffToProcess = Array.from(staffById.values())
  console.log('🧪 completeAuditsForRateAllTask - scope:', {
    taskId,
    auditDateStr,
    anchorAuditId: anchorId,
    anchorStaffId: anchorStaff,
    statusNorm,
    insertCategoryId,
    insertSubcategoryId,
    shopScopeId,
    allShops,
    scope: allShops
      ? 'all-shops'
      : shopScopeId != null
        ? `shop=${shopScopeId}`
        : anchorStaff != null
          ? `peer-shops-of-staff=${anchorStaff}`
          : 'anchor-only',
    matched_staff_count: staffToProcess.length,
    matched_staff_ids: staffToProcess.map((s) => s.id)
  })
  if (staffToProcess.length === 0) {
    return { updated: 0, audit_photo: finalAuditPhoto }
  }

  let updatedCount = 0
  let insertedCount = 0
  const perStaffSummary = []

  for (const row of staffToProcess) {
    const staffId = row.id
    const staffShopId = await shopIdForStaff(db, staffId, shopId)
    const { sql: scopeSql, params: scopeParams } = buildRateAllAuditScopeSql(
      auditDateStr,
      anchorId,
      staffId,
      anchorStaff
    )
    const [existingList] = await db.execute(
      `SELECT id, status, earned_points, locked_session_id FROM audits
       WHERE staff_id = ? AND task_id = ?
       AND (${scopeSql})
       ORDER BY id DESC
       LIMIT 1`,
      [staffId, taskId, ...scopeParams]
    )
    // Line audited in a closed session is locked: leave this staff unchanged
    if (existingList.length > 0 && existingList[0].locked_session_id != null) {
      perStaffSummary.push({ staffId, action: 'locked', auditId: existingList[0].id })
      continue
    }
    await reopenDayWithNewSession(staffId, auditDateStr, user.id)

    if (existingList.length > 0) {
      const auditRow = existingList[0]
      const wasCompleted = String(auditRow.status || '').toLowerCase() === 'completed'

      try {
        await db.execute(
          'UPDATE audits SET status = ?, earned_points = ?, completed_at = ?, reviewed_at = ?, audited_by_user_id = ?, last_audited_at = ?, audit_photo = IFNULL(?, audit_photo), shop_id = COALESCE(?, shop_id, (SELECT MIN(ssf.shop_id) FROM staff_shops ssf WHERE ssf.staff_id = audits.staff_id)), audit_date = ? WHERE id = ?',
          [
            statusNorm,
            isCompleted ? taskPoints : 0,
            isCompleted ? createdAtSql : null,
            new Date(),
            user.id,
            new Date(),
            finalAuditPhoto,
            staffShopId,
            auditDateStr,
            auditRow.id
          ]
        )

        await db.execute(
          `INSERT INTO audit_logs (audit_id, staff_id, task_id, category_id, old_status, new_status, audited_by_user_id, audit_date)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [auditRow.id, staffId, taskId, insertCategoryId, auditRow.status, statusNorm, user.id, auditDateStr]
        )
        updatedCount++
      } catch (err) {
        console.error('❌ Per-staff UPDATE failed', { staffId, auditId: auditRow.id, error: err.message })
        throw err
      }
      perStaffSummary.push({ staffId, action: 'updated', auditId: auditRow.id })

      if (isCompleted && !wasCompleted) {
        await db.execute('UPDATE staff SET total_points = total_points + ? WHERE id = ?', [taskPoints, staffId])
        await checkAndAwardBonuses(staffId)
      } else if (!isCompleted && wasCompleted) {
        await db.execute('UPDATE staff SET total_points = total_points - ? WHERE id = ?', [taskPoints, staffId])
      }
    } else {
      try {
        const [result] = await db.execute(
          'INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points, created_at, completed_at, reviewed_at, audited_by_user_id, last_audited_at, audit_photo, shop_id, audit_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
          [
            staffId,
            insertCategoryId,
            insertSubcategoryId,
            taskId,
            statusNorm,
            isCompleted ? taskPoints : 0,
            createdAtSql,
            isCompleted ? createdAtSql : null,
            new Date(),
            user.id,
            new Date(),
            finalAuditPhoto,
            staffShopId ?? (await insertShopIdForStaff(db, staffId, shopId)),
            auditDateStr
          ]
        )

        if (isCompleted) {
          await db.execute('UPDATE staff SET total_points = total_points + ? WHERE id = ?', [taskPoints, staffId])
          await checkAndAwardBonuses(staffId)
        }

        await db.execute(
          `INSERT INTO audit_logs (audit_id, staff_id, task_id, category_id, old_status, new_status, audited_by_user_id, audit_date)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
          [result.insertId, staffId, taskId, insertCategoryId, null, statusNorm, user.id, auditDateStr]
        )
        updatedCount++
        insertedCount++
        perStaffSummary.push({ staffId, action: 'inserted', auditId: result.insertId })
      } catch (err) {
        console.error('❌ Per-staff INSERT failed', { staffId, taskId, error: err.message })
        throw err
      }
    }
  }

  console.log('✅ completeAuditsForRateAllTask - summary:', {
    taskId,
    statusNorm,
    matched: staffToProcess.length,
    updated_rows: updatedCount,
    inserted_rows: insertedCount,
    per_staff: perStaffSummary
  })

  return { updated: updatedCount, audit_photo: finalAuditPhoto }
}

/**
 * Carry-over for GET /audits?date= (one audit per month): a task completed on an earlier day of
 * the same month is shown as completed on the selected day, as long as the task was not audited
 * on the selected day itself.
 * - Its session is still open → the task can still be changed (edits stay on its own day).
 * - Its session was closed → the task is locked (read-only) and cannot be audited again.
 * Display only: the carried line stays on its own day, so reports do not count it twice.
 * A new month starts with all tasks new.
 */
async function applyCompletedCarryOver(rows, staffId, dayStr) {
  const month = monthKeyFromDateStr(dayStr)
  if (!Array.isArray(rows) || rows.length === 0 || !month) return rows

  const isTouched = (r) =>
    r.id != null &&
    (String(r.raw_status || '').toLowerCase() === 'completed' ||
      r.raw_last_audited_at != null ||
      r.raw_audited_by_user_id != null)
  if (!rows.some((r) => !isTouched(r))) return rows

  const [prevRows] = await db.execute(
    `
    SELECT
      a.id, a.task_id, a.status, a.earned_points, a.completed_at, a.created_at, a.updated_at,
      a.reviewed_at, a.bonus_id, a.audited_by_user_id, a.last_audited_at, a.audit_photo,
      a.locked_session_id,
      DATE_FORMAT(COALESCE(a.audit_date, a.created_at), '%Y-%m-%d') AS row_day,
      u.username AS audited_by_username
    FROM audits a
    LEFT JOIN users u ON u.id = a.audited_by_user_id
    WHERE a.staff_id = ?
      AND DATE_FORMAT(COALESCE(a.audit_date, a.created_at), '%Y-%m') = ?
      AND DATE_FORMAT(COALESCE(a.audit_date, a.created_at), '%Y-%m-%d') < ?
      AND (a.status = 'completed' OR a.last_audited_at IS NOT NULL OR a.audited_by_user_id IS NOT NULL)
    ORDER BY COALESCE(a.audit_date, DATE(a.created_at)) DESC, a.id DESC
    `,
    [staffId, month, dayStr]
  )

  // Latest earlier audit per task; carry it when it is completed (its lock comes along)
  const carryByTask = new Map()
  const seenTasks = new Set()
  for (const p of prevRows) {
    const tid = Number(p.task_id)
    if (seenTasks.has(tid)) continue
    seenTasks.add(tid)
    if (String(p.status || '').toLowerCase() === 'completed') carryByTask.set(tid, p)
  }
  if (carryByTask.size === 0) return rows

  return rows.map((r) => {
    if (isTouched(r)) return r
    const p = carryByTask.get(Number(r.task_id))
    if (!p) return r
    return {
      ...r,
      id: p.id,
      status: 'completed',
      raw_status: 'completed',
      earned_points: p.earned_points,
      completed_at: p.completed_at,
      created_at: p.created_at,
      updated_at: p.updated_at,
      reviewed_at: p.reviewed_at,
      bonus_id: p.bonus_id,
      audited_by_user_id: p.audited_by_user_id,
      raw_audited_by_user_id: p.audited_by_user_id,
      audited_by_username: p.audited_by_username || null,
      last_audited_at: p.last_audited_at,
      raw_last_audited_at: p.last_audited_at,
      audit_photo: p.audit_photo,
      locked_session_id: p.locked_session_id ?? null,
      // Day the line belongs to; edits from the selected day keep it on this day
      carried_from_date: p.row_day
    }
  })
}

const jwt = require('jsonwebtoken')
const { getBranchId } = require('../utils/categoryScope')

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

router.get('/', requirePermission('auditing.view'), async (req, res) => {
  try {
    const user = getUserFromRequest(req)

    const {
      staff_id,
      shop_id,
      category_id,
      subcategory_id,
      task_id,
      status,
      min_months,
      month,
      date,
      date_field,
      auto_assign
    } = req.query

    // Log only params the client actually sent (omit missing keys; avoids misleading `undefined`)
    console.log('🔍 GET /audits - Query params:', { ...req.query })

    if (date && !/^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
      return res.status(400).json({
        error: 'date must be in YYYY-MM-DD format'
      })
    }

    if (month && !/^\d{4}-\d{2}$/.test(String(month))) {
      return res.status(400).json({
        error: 'month must be in YYYY-MM format'
      })
    }

    if (!staff_id) {
      return res.status(400).json({
        error: 'staff_id is required'
      })
    }

    const staffIdInt = parseInt(staff_id, 10)

    if (!Number.isFinite(staffIdInt)) {
      return res.status(400).json({
        error: 'staff_id must be a valid number'
      })
    }

    const dayStr = date ? String(date).trim() : month ? `${month}-01` : null
    const monthScope = resolveMonthScope(date, month)
    const createdAtForInsert = dayStr ? `${dayStr} 00:00:00` : null

    if (date && month && monthScope && String(month).trim() !== monthScope) {
      console.warn(
        `GET /audits: month param (${month}) ignored; using month from date (${monthScope})`
      )
    }

    const isSuperAdmin =
      user &&
      (
        Number(user.roleId) === 1 ||
        (user.role && String(user.role).toLowerCase().includes('super admin')) ||
        (Object.prototype.hasOwnProperty.call(user, 'branchId') && user.branchId == null) // no branch (login token) = Super Admin scope
      )

    // Same as /tasks route
    const branchId = user && user.branchId

    /**
     * Get selected category name.
     *
     * This is important because your task page appears to show 55 Boutique tasks,
     * but category_id=143 only returns 6.
     *
     * So we match by:
     * - exact category_id
     * - OR same category name
     */
    let selectedCategoryName = null

    if (category_id) {
      const [categoryRows] = await db.execute(
        'SELECT id, name FROM categories WHERE id = ? LIMIT 1',
        [category_id]
      )

      if (categoryRows.length > 0) {
        selectedCategoryName = categoryRows[0].name
      }

      console.log('🧪 Selected category debug:', {
        category_id,
        selectedCategoryName
      })
    }

    /**
     * Same task visibility as /tasks route.
     */
    let taskVisibilitySql = ''
    const taskVisibilityParams = []

    if (isSuperAdmin) {
      taskVisibilitySql = ' AND t.branch_id IS NULL'
    } else if (branchId) {
      taskVisibilitySql = `
        AND (
          (
            t.branch_id IS NULL
            AND NOT EXISTS (
              SELECT 1
              FROM tasks override_task
              WHERE override_task.branch_id = ?
                AND override_task.parent_task_id = t.id
            )
          )
          OR t.branch_id = ?
        )
      `
      taskVisibilityParams.push(branchId, branchId)
    } else {
      taskVisibilitySql = ' AND 1=0'
    }

    /**
     * Category filter helper.
     *
     * Use this anywhere we filter tasks by selected category.
     */
    const buildCategoryFilter = () => {
      const filters = []
      const params = []

      if (category_id && selectedCategoryName) {
        filters.push(`
          AND (
            t.category_id = ?
            OR LOWER(TRIM(c.name)) = LOWER(TRIM(?))
          )
        `)
        params.push(category_id, selectedCategoryName)
      } else if (category_id) {
        filters.push('AND t.category_id = ?')
        params.push(category_id)
      }

      return {
        sql: filters.join('\n'),
        params
      }
    }

    /**
     * Debug count:
     * Shows how many tasks are visible in the selected category/name.
     */
    if (category_id) {
      const categoryFilter = buildCategoryFilter()

      const [debugRows] = await db.execute(
        `
        SELECT 
          COUNT(*) AS visible_task_count,
          GROUP_CONCAT(DISTINCT t.category_id ORDER BY t.category_id) AS category_ids,
          GROUP_CONCAT(DISTINCT c.name ORDER BY c.name) AS category_names
        FROM tasks t
        LEFT JOIN categories c ON t.category_id = c.id
        LEFT JOIN subcategories sub ON t.subcategory_id = sub.id
        WHERE 1=1
        ${taskVisibilitySql}
        ${categoryFilter.sql}
        `,
        [
          ...taskVisibilityParams,
          ...categoryFilter.params
        ]
      )

      console.log('🧪 Visible selected category tasks count:', debugRows[0])
    }

    let sessionMeta = null
    if (date && staffIdInt) {
      try {
        sessionMeta = await ensureAuditSessionForDate(staffIdInt, date, user?.id)
        console.log('📅 Audit session for date:', sessionMeta)
      } catch (sessionErr) {
        console.error('ensureAuditSessionForDate:', sessionErr)
        return res.status(sessionErr.statusCode || 500).json({
          error: sessionErr.message || 'Failed to initialize audit session'
        })
      }
    }

    /**
     * AUTO ASSIGN
     *
     * Uses:
     * - FROM tasks
     * - LEFT JOIN categories
     * - LEFT JOIN subcategories
     * - same branch visibility as /tasks
     * - no level filter
     * - no required subcategory
     * - category filter by ID OR same category name
     */
    // Also on a closed day: tasks not audited in the closed session stay open for a new session
    if (auto_assign === 'true' && staff_id && (date || month)) {
      try {
        const [staffRows] = await db.execute(
          'SELECT id, current_level, branch_id FROM staff WHERE id = ?',
          [staffIdInt]
        )

        if (staffRows.length > 0) {
          const autoAssignFilters = []
          const autoAssignParams = []

          const categoryFilter = buildCategoryFilter()

          if (categoryFilter.sql) {
            autoAssignFilters.push(categoryFilter.sql)
            autoAssignParams.push(...categoryFilter.params)
          }

          if (subcategory_id) {
            autoAssignFilters.push('AND t.subcategory_id = ?')
            autoAssignParams.push(subcategory_id)
          }

          if (task_id) {
            autoAssignFilters.push('AND t.id = ?')
            autoAssignParams.push(task_id)
          }

          console.log(
            `🔄 Auto-assigning audits: staff=${staffIdInt}, branch=${branchId || 'global'}, category_id=${category_id || 'all'}, category_name=${selectedCategoryName || 'none'}, subcategory=${subcategory_id || 'all'}, task=${task_id || 'all'}, dayStr=${dayStr}, monthScope=${monthScope}`
          )

          const inheritFromPrevious = false
          const autoAssignPrevJoin = inheritFromPrevious ? previousAuditJoinSql() : ''
          const autoAssignStatusSql = inheritFromPrevious
            ? "COALESCE(prev.status, 'pending')"
            : "'pending'"
          const autoAssignPointsSql = inheritFromPrevious
            ? "CASE WHEN COALESCE(prev.status, 'pending') = 'completed' THEN COALESCE(t.points, 0) ELSE 0 END"
            : '0'
          const autoAssignCompletedAtSql = inheritFromPrevious
            ? 'CASE WHEN COALESCE(prev.status, \'pending\') = \'completed\' THEN ? ELSE NULL END'
            : 'NULL'
          // Save the selected shop on the new lines (or the staff's first assigned shop when the
          // selected one is not theirs / "all shops"), so no audit line is left without a shop.
          const autoAssignShopId = await insertShopIdForStaff(db, staffIdInt, shop_id)

          const [result] = await db.execute(
            `
            INSERT INTO audits (
              staff_id,
              category_id,
              subcategory_id,
              task_id,
              status,
              earned_points,
              created_at,
              audit_date,
              completed_at,
              shop_id
            )
            SELECT
              ?,
              t.category_id,
              t.subcategory_id,
              t.id,
              ${autoAssignStatusSql},
              ${autoAssignPointsSql},
              ?,
              ?,
              ${autoAssignCompletedAtSql},
              ?
            FROM tasks t
            LEFT JOIN categories c
              ON t.category_id = c.id
            LEFT JOIN subcategories sc
              ON t.subcategory_id = sc.id
            ${autoAssignPrevJoin}
            WHERE 1=1
            ${taskVisibilitySql}
            ${autoAssignFilters.join('\n')}
              AND NOT EXISTS (
                SELECT 1
                FROM audits a
                WHERE a.staff_id = ?
                  AND a.task_id = t.id
                  AND DATE_FORMAT(COALESCE(a.audit_date, a.created_at), '${date ? '%Y-%m-%d' : '%Y-%m'}') = ?
              )
            `,
            inheritFromPrevious
              ? [
                  staffIdInt,
                  createdAtForInsert,
                  dayStr,
                  createdAtForInsert,
                  autoAssignShopId,
                  staffIdInt,
                  date ? dayStr : monthScope,
                  dayStr,
                  ...taskVisibilityParams,
                  ...autoAssignParams,
                  staffIdInt,
                  date ? dayStr : monthScope
                ]
              : [
                  staffIdInt,
                  createdAtForInsert,
                  dayStr,
                  autoAssignShopId,
                  ...taskVisibilityParams,
                  ...autoAssignParams,
                  staffIdInt,
                  date ? dayStr : monthScope
                ]
          )

          console.log(
            `✅ Auto-assigned ${result.affectedRows} audit(s) for staff ${staffIdInt}, category_id ${category_id || 'all'}, category_name ${selectedCategoryName || 'none'}`
          )
        } else {
          console.log(`⚠️ Staff not found: ${staffIdInt}`)
        }
      } catch (autoAssignError) {
        console.error('Error in auto-assign:', autoAssignError)
      }
    }

    /**
     * FETCH
     *
     * Starts from tasks table, so it returns same tasks as /tasks.
     */
    let latestAuditDateFilter = ''
    const latestAuditParams = []

    if (date) {
      latestAuditDateFilter =
        "AND DATE_FORMAT(COALESCE(audit_date, created_at), '%Y-%m-%d') = ?"
      latestAuditParams.push(String(date).trim())
    } else if (monthScope) {
      latestAuditDateFilter =
        "AND DATE_FORMAT(COALESCE(audit_date, created_at), '%Y-%m') = ?"
      latestAuditParams.push(monthScope)
    }

    const fetchPrevJoin = ''
    const fetchPrevParams = []

    const statusSelectSql = "COALESCE(a.status, 'pending')"
    const earnedPointsSelectSql = 'COALESCE(a.earned_points, 0)'
    const auditPhotoSelectSql = 'a.audit_photo'
    const auditedBySelectSql = 'a.audited_by_user_id'
    const lastAuditedSelectSql = 'a.last_audited_at'
    const completedAtSelectSql = 'a.completed_at'

    let query = `
      SELECT
        a.id,
        ? AS staff_id,

        t.category_id,
        t.subcategory_id,
        t.id AS task_id,

        ${statusSelectSql} AS status,
        ${earnedPointsSelectSql} AS earned_points,

        ${completedAtSelectSql} AS completed_at,
        COALESCE(a.created_at, ?) AS created_at,
        a.updated_at,
        a.reviewed_at,
        a.bonus_id,
        ${auditedBySelectSql} AS audited_by_user_id,
        ${lastAuditedSelectSql} AS last_audited_at,
        ${auditPhotoSelectSql} AS audit_photo,
        NULL AS previous_status,

        a.status AS raw_status,
        a.last_audited_at AS raw_last_audited_at,
        a.audited_by_user_id AS raw_audited_by_user_id,
        a.locked_session_id,

        s_staff.name AS staff_name,
        s_staff.designation,
        s_staff.branch_id,

        c.name AS category_name,
        sub.name AS subcategory_name,

        t.level AS task_level,
        t.points AS task_points,
        t.task_details,
        t.reference_photo,

        TIMESTAMPDIFF(MONTH, s_staff.joining_date, CURDATE()) AS months_worked,

        u.username AS audited_by_username

      FROM tasks t

      LEFT JOIN categories c
        ON t.category_id = c.id

      LEFT JOIN subcategories sub
        ON t.subcategory_id = sub.id

      INNER JOIN staff s_staff
        ON s_staff.id = ?

      LEFT JOIN (
        SELECT
          MAX(id) AS latest_id,
          task_id
        FROM audits
        WHERE staff_id = ?
        ${latestAuditDateFilter}
        GROUP BY task_id
      ) latest_audits
        ON latest_audits.task_id = t.id

      LEFT JOIN audits a
        ON a.id = latest_audits.latest_id

      ${fetchPrevJoin}

      LEFT JOIN users u
        ON u.id = a.audited_by_user_id

      WHERE 1=1
    `

    const params = [
      staffIdInt,
      createdAtForInsert,
      staffIdInt,
      staffIdInt,
      ...latestAuditParams,
      ...fetchPrevParams
    ]

    /**
     * Same staff isolation.
     */
    if (!isSuperAdmin && branchId) {
      query += ' AND s_staff.branch_id = ?'
      params.push(branchId)
    }

    /**
     * Same task visibility as /tasks.
     */
    query += taskVisibilitySql
    params.push(...taskVisibilityParams)

    /**
     * Category filter by ID OR selected category name.
     */
    const finalCategoryFilter = buildCategoryFilter()

    if (finalCategoryFilter.sql) {
      query += ` ${finalCategoryFilter.sql}`
      params.push(...finalCategoryFilter.params)
    }

    if (subcategory_id) {
      query += ' AND t.subcategory_id = ?'
      params.push(subcategory_id)
    }

    if (task_id) {
      query += ' AND t.id = ?'
      params.push(task_id)
    }

    // With a date, the status filter runs after the open-session carry-over (below)
    if (status && !date) {
      query += ` AND (${statusSelectSql}) = ?`
      params.push(status)
    }

    if (date) {
      query += ` AND (a.id IS NULL OR DATE_FORMAT(COALESCE(a.audit_date, a.created_at), '%Y-%m-%d') = ?)`
      params.push(String(date).trim())
    } else if (monthScope) {
      query += ` AND (a.id IS NULL OR DATE_FORMAT(COALESCE(a.audit_date, a.created_at), '%Y-%m') = ?)`
      params.push(monthScope)
    }

    if (min_months) {
      query += ' AND TIMESTAMPDIFF(MONTH, s_staff.joining_date, CURDATE()) >= ?'
      params.push(parseInt(min_months, 10))
    }

    query += ' ORDER BY t.created_at DESC'

    console.log('🔍 GET /audits - Final query:', query)
    console.log('🔍 GET /audits - Query params:', params)

    const [queriedAudits] = await db.execute(query, params)

    // Tasks completed on an earlier day of this month show as completed on this day (locked if closed)
    let audits = queriedAudits
    if (date) {
      try {
        audits = await applyCompletedCarryOver(queriedAudits, staffIdInt, dayStr)
      } catch (carryErr) {
        console.error('applyCompletedCarryOver:', carryErr)
        audits = queriedAudits
      }
      if (status) {
        const wanted = String(status).trim().toLowerCase()
        audits = audits.filter((a) => String(a.status || 'pending').toLowerCase() === wanted)
      }
    }

    const auditsWithUserIds = audits.filter(
      a =>
        a.audited_by_user_id &&
        (!a.audited_by_username || a.audited_by_username.trim() === '')
    )

    if (auditsWithUserIds.length > 0) {
      const userIds = [
        ...new Set(auditsWithUserIds.map(a => a.audited_by_user_id))
      ]

      if (userIds.length > 0) {
        const placeholders = userIds.map(() => '?').join(',')

        const [userRows] = await db.execute(
          `SELECT id, username FROM users WHERE id IN (${placeholders})`,
          userIds
        )

        const userMap = new Map()

        userRows.forEach(u => {
          userMap.set(u.id, u.username)
        })

        audits.forEach(audit => {
          if (
            audit.audited_by_user_id &&
            (!audit.audited_by_username ||
              audit.audited_by_username.trim() === '')
          ) {
            const username = userMap.get(audit.audited_by_user_id)

            if (username) {
              audit.audited_by_username = username
            }
          }
        })
      }
    }

    console.log(`✅ GET /audits - Returning ${audits.length} audits/tasks (before month scope filter)`)

    const monthScopedAudits =
      monthScope && Array.isArray(audits)
        ? audits.map((row) => {
            if (!row?.id) return row
            const rowMonth = auditRowMonthKey(row)
            if (rowMonth && rowMonth !== monthScope) {
              return stripAuditRowToPending(row)
            }
            return row
          })
        : audits

    console.log(`✅ GET /audits - Month scope ${monthScope || 'none'}: ${monthScopedAudits.length} rows`)

    let dayOpen = true
    if (date && staffIdInt) {
      dayOpen = await getAuditDayOpen(staffIdInt, date)
      if (!sessionMeta) {
        try {
          sessionMeta = await ensureAuditSessionForDate(staffIdInt, date, user?.id)
        } catch (_) {
          /* session already ensured or non-fatal */
        }
      }
    }

    const sessionFields = sessionMeta?.session
      ? {
          init_type: sessionMeta.init_type,
          audit_session_id: sessionMeta.session.audit_session_id,
          session_dates: sessionMeta.session.session_dates || [],
          copied_from_audit_date: sessionMeta.session.copied_from_audit_date,
          closed_at: sessionMeta.session.closed_at,
          closed_by_username: sessionMeta.session.closed_by_username
        }
      : {}

    const auditsWithUsername = monthScopedAudits.map((audit) =>
      enrichAuditRowWithDayStatus(
        {
          ...audit,
          audited_by_username: audit.audited_by_username || null
        },
        dayOpen,
        sessionFields
      )
    )

    if (sessionMeta && auditsWithUsername.length > 0) {
      res.setHeader('X-Audit-Session-Init', sessionMeta.init_type || 'existing')
      if (sessionMeta.copied_from_audit_date) {
        res.setHeader('X-Audit-Session-Copied-From', sessionMeta.copied_from_audit_date)
      }
    }

    return res.json(auditsWithUsername)
  } catch (error) {
    console.error(error)

    return res.status(500).json({
      error: 'Failed to fetch audits'
    })
  }
})
// Get all audits
// router.get('/', requirePermission('auditing.view'), async (req, res) => {
//   try {
//     const user = getUserFromRequest(req)
//     const { staff_id, category_id, subcategory_id, task_id, status, level, min_months, month, date, date_field, auto_assign } = req.query
    
//     console.log('🔍 GET /audits - Query params:', {
//       staff_id,
//       level,
//       month,
//       date,
//       auto_assign,
//       date_field
//     })
    
//     // Auto-assign audits if requested (when date or month, staff_id, and level are provided)
//     if (auto_assign === 'true' && staff_id && level && (date || month)) {
//       try {
//         const staffIdInt = parseInt(staff_id, 10)
//         const levelInt = parseInt(level, 10)
        
//         if (Number.isFinite(staffIdInt) && Number.isFinite(levelInt)) {
//           // Get staff info
//           const [staffRows] = await db.execute('SELECT id, current_level, branch_id FROM staff WHERE id = ?', [staffIdInt])
//           if (staffRows.length > 0) {
//             const staff = staffRows[0]
//             const staffLevel = Number(staff.current_level || 0)
            
//             // Only auto-assign if staff level matches the requested level
//             if (staffLevel === levelInt) {
//               // Use calendar date strings for created_at so DATE_FORMAT(..., '%Y-%m-%d') matches the
//               // date picker. new Date('YYYY-MM-DD') is UTC midnight; mysql2/local TZ can shift the
//               // stored day so future/picked days don't match the query.
//               const dayStr = date ? String(date).trim() : `${month}-01`
//               const targetMonth = date ? date.substring(0, 7) : month
//               const createdAtForInsert = `${dayStr} 00:00:00`

//               // Same task visibility as routes/tasks.js — avoid assigning branch-hidden tasks
//               const isSuperAdmin =
//                 user &&
//                 (Number(user.roleId) === 1 ||
//                   (user.role && String(user.role).toLowerCase().includes('super admin')))
//               const tokenBranchId = user && (user.branchId != null ? user.branchId : user.branch_id)
//               let taskBranchSql = ''
//               const taskBranchParams = []
//               if (isSuperAdmin) {
//                 taskBranchSql = ' AND t.branch_id IS NULL'
//               } else if (tokenBranchId != null && Number(tokenBranchId) !== 0) {
//                 taskBranchSql = ' AND (t.branch_id IS NULL OR t.branch_id = ?)'
//                 taskBranchParams.push(tokenBranchId)
//               } else {
//                 taskBranchSql = ' AND 1=0'
//               }

//               console.log(`🔄 Auto-assigning audits: staff=${staffIdInt}, level=${staffLevel}, dayStr=${dayStr}, targetMonth=${targetMonth}`)
              
//               // INNER JOIN categories/subcategories so orphan tasks (bad category_id) don't fail the whole INSERT (FK audits_ibfk_2/3)
//               const [result] = await db.execute(
//                 `
//                 INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points, created_at)
//                 SELECT ?, t.category_id, t.subcategory_id, t.id, 'pending', 0, ?
//                 FROM tasks t
//                 INNER JOIN categories c ON c.id = t.category_id
//                 INNER JOIN subcategories sc ON sc.id = t.subcategory_id AND sc.category_id = t.category_id
//                 WHERE FIND_IN_SET(?, t.level) > 0
//                 ${taskBranchSql}
//                   AND NOT EXISTS (
//                     SELECT 1 FROM audits a
//                     WHERE a.staff_id = ?
//                       AND a.task_id = t.id
//                       AND DATE_FORMAT(a.created_at, '%Y-%m-%d') = ?
//                   )
//                 `,
//                 [staffIdInt, createdAtForInsert, levelInt, ...taskBranchParams, staffIdInt, dayStr]
//               )
              
//               if (result.affectedRows > 0) {
//                 console.log(`✅ Auto-assigned ${result.affectedRows} audit(s) for staff ${staffIdInt}, level ${levelInt}, month ${targetMonth}`)
//               } else {
//                 console.log(`ℹ️  No new audits to assign for staff ${staffIdInt}, level ${levelInt}, month ${targetMonth} (all tasks already have audits)`)
//               }
//             }
//           }
//         }
//       } catch (autoAssignError) {
//         console.error('Error in auto-assign:', autoAssignError)
//         // Continue with normal fetch even if auto-assign fails
//       }
//     }
    
//     let query = `
//       SELECT a.id, a.staff_id, a.category_id, a.subcategory_id, a.task_id, 
//              a.status, a.earned_points, a.completed_at, a.created_at, a.updated_at, 
//              a.reviewed_at, a.bonus_id,
//              a.audited_by_user_id,
//              a.last_audited_at,
//              a.audit_photo,
//              s.name as staff_name, s.designation, s.branch_id, 
//              c.name as category_name, 
//              sub.name as subcategory_name, 
//              t.level as task_level, t.points as task_points, t.task_details, t.reference_photo,
//              TIMESTAMPDIFF(MONTH, s.joining_date, CURDATE()) as months_worked,
//              u.username as audited_by_username
//       FROM audits a
//       JOIN (
//         SELECT MAX(id) as latest_id FROM audits
//         WHERE 1=1
//         ${staff_id ? ' AND staff_id = ?' : ''}
//         ${month && !date ? " AND DATE_FORMAT(created_at, '%Y-%m') = ?" : ""}
//         ${date ? " AND DATE_FORMAT(created_at, '%Y-%m-%d') = ?" : ""}
//         GROUP BY staff_id, task_id, DATE_FORMAT(created_at, '%Y-%m-%d')
//       ) latest_audits ON a.id = latest_audits.latest_id
//       LEFT JOIN staff s ON a.staff_id = s.id
//       LEFT JOIN categories c ON a.category_id = c.id
//       LEFT JOIN subcategories sub ON a.subcategory_id = sub.id
//       LEFT JOIN tasks t ON a.task_id = t.id
//       LEFT JOIN users u ON a.audited_by_user_id = u.id
//       WHERE 1=1
//     `
//     const subParams = []
//     if (staff_id) subParams.push(staff_id)
//     if (month && !date) subParams.push(month)
//     if (date) subParams.push(date)

//     const params = [...subParams]

//     // Branch isolation: only branch users get filtered by staff.branch_id; Super Admin (branchId null/0) sees audits for selected staff
//     const effectiveBranchId = getBranchId(user)
//     const isBranchUser = effectiveBranchId != null && Number(effectiveBranchId) !== 0
//     if (isBranchUser) {
//       query += ' AND s.branch_id = ?'
//       params.push(effectiveBranchId)
//     }
//     if (staff_id) {
//       query += ' AND a.staff_id = ?'
//       params.push(staff_id)
//     }
//     if (category_id) {
//       query += ' AND a.category_id = ?'
//       params.push(category_id)
//     }
//     if (subcategory_id) {
//       query += ' AND a.subcategory_id = ?'
//       params.push(subcategory_id)
//     }
//     if (task_id) {
//       query += ' AND a.task_id = ?'
//       params.push(task_id)
//     }
//     if (status) {
//       query += ' AND a.status = ?'
//       params.push(status)
//     }
//     if (level) {
//       query += ' AND FIND_IN_SET(?, t.level) > 0'
//       params.push(level)
//     }
//     if (min_months) {
//       query += ' AND TIMESTAMPDIFF(MONTH, s.joining_date, CURDATE()) >= ?'
//       params.push(parseInt(min_months))
//     }
//     // Handle month and date filters - prioritize date if both are provided
//     if (date) {
//       // Expecting YYYY-MM-DD; filter by month of created_at to show all audits for that month
//       // This allows showing audits created on any date within the selected month
//       if (!/^\d{4}-\d{2}-\d{2}$/.test(String(date))) {
//         return res.status(400).json({ error: 'date must be in YYYY-MM-DD format' })
//       }
//       // Extract month from date (YYYY-MM) and filter by month of created_at
//       const dateMonth = String(date).substring(0, 7)
//       const field = String(date_field).toLowerCase() === 'completed' ? 'a.completed_at' : 
//                     String(date_field).toLowerCase() === 'audited' ? 'a.last_audited_at' : 'a.created_at'
//       query += ` AND DATE_FORMAT(${field}, '%Y-%m') = ?`
//       params.push(dateMonth)
//     } else if (month) {
//       // Expecting YYYY-MM; allow filtering by created_at (default) or completed_at
//       const field = String(date_field).toLowerCase() === 'completed' ? 'a.completed_at' : 'a.created_at'
//       query += ` AND DATE_FORMAT(${field}, '%Y-%m') = ?`
//       params.push(month)
//     }

//     query += ' ORDER BY a.created_at DESC'
    
//     console.log('🔍 GET /audits - Final query:', query)
//     console.log('🔍 GET /audits - Query params:', params)
    
//     const [audits] = await db.execute(query, params)
    
//     // Fix missing usernames by fetching them individually if JOIN didn't work
//     const auditsWithUserIds = audits.filter(a => a.audited_by_user_id && (!a.audited_by_username || a.audited_by_username.trim() === ''))
//     if (auditsWithUserIds.length > 0) {
//       console.log(`⚠️  ${auditsWithUserIds.length} audits missing usernames, fetching individually...`)
      
//       // Get unique user IDs
//       const userIds = [...new Set(auditsWithUserIds.map(a => a.audited_by_user_id))]
//       const placeholders = userIds.map(() => '?').join(',')
//       const [userRows] = await db.execute(
//         `SELECT id, username FROM users WHERE id IN (${placeholders})`,
//         userIds
//       )
      
//       // Create a map of user_id -> username
//       const userMap = new Map()
//       userRows.forEach(u => {
//         userMap.set(u.id, u.username)
//       })
      
//       // Update audits with usernames
//       let fixedCount = 0
//       audits.forEach(audit => {
//         if (audit.audited_by_user_id && (!audit.audited_by_username || audit.audited_by_username.trim() === '')) {
//           const username = userMap.get(audit.audited_by_user_id)
//           if (username) {
//             audit.audited_by_username = username
//             fixedCount++
//             if (fixedCount <= 5) {
//               console.log(`  ✅ Fixed audit ${audit.id}: ${username}`)
//             }
//           } else {
//             console.log(`  ⚠️  User ${audit.audited_by_user_id} not found in users table`)
//           }
//         }
//       })
//       if (fixedCount > 5) {
//         console.log(`  ✅ Fixed ${fixedCount} audits total`)
//       }
//     }
    
//     // Debug: Log first few audits with detailed info
//     if (audits.length > 0) {
//       console.log(`🔍 Sample audits (first 3) - Final state before sending:`)
//       audits.slice(0, 3).forEach((audit, idx) => {
//         console.log(`  ${idx + 1}. ID: ${audit.id}`)
//         console.log(`     audited_by_user_id: ${audit.audited_by_user_id}`)
//         console.log(`     audited_by_username: "${audit.audited_by_username || 'NULL'}" (type: ${typeof audit.audited_by_username})`)
//         console.log(`     last_audited_at: ${audit.last_audited_at || 'NULL'}`)
//         // Check if field exists
//         console.log(`     Has audited_by_username field: ${('audited_by_username' in audit)}`)
//       })
//     }
    
//     console.log(`✅ GET /audits - Returning ${audits.length} audits`)
    
//     // Ensure all audits have the username field set (even if null)
//     const auditsWithUsername = audits.map(audit => ({
//       ...audit,
//       audited_by_username: audit.audited_by_username || (audit.audited_by_user_id ? null : null)
//     }))
    
//     res.json(auditsWithUsername)
//   } catch (error) {
//     console.error(error)
//     res.status(500).json({ error: 'Failed to fetch audits' })
//   }
// })

// Create audit assignment (single or multiple staff)
router.post('/', requirePermission('auditing.create'), async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    const { staff_ids, staff_id, category_id, subcategory_id, task_id, status, month } = req.body
    
    // Support both single staff_id and multiple staff_ids
    const staffIds = staff_ids && Array.isArray(staff_ids) ? staff_ids : (staff_id ? [staff_id] : [])
    
    if (staffIds.length === 0) {
      return res.status(400).json({ error: 'At least one staff member must be selected' })
    }
    
    // Get task level and points
    const [tasks] = await db.execute('SELECT level, points, job_role_id FROM tasks WHERE id = ?', [task_id])
    if (tasks.length === 0) {
      return res.status(404).json({ error: 'Task not found' })
    }

    const taskLevel = tasks[0].level
    const taskPoints = tasks[0].points
    const earnedPoints = status === 'completed' ? taskPoints : 0

    // Enforce: only assign tasks to staff with the same level
    const placeholders = staffIds.map(() => '?').join(',')
    const [staffRows] = await db.execute(
      `SELECT id, name, current_level, job_role_id FROM staff WHERE id IN (${placeholders})`,
      staffIds
    )
    const idToLevel = new Map(staffRows.map(r => [String(r.id), Number(r.current_level || 0)]))
    const taskLevels = String(taskLevel).split(',').map(l => l.trim())
    const mismatches = staffIds
      .filter(id => !taskLevels.includes(String(idToLevel.get(String(id)))))
      .map(id => {
        const row = staffRows.find(r => String(r.id) === String(id))
        return `${row?.name || id} (level ${idToLevel.get(String(id)) ?? 'N/A'})`
      })
    const taskJobRoleId = tasks[0].job_role_id ?? null
    const roleMismatches = staffRows
      .filter(r => taskJobRoleId != null && Number(r.job_role_id || 0) !== Number(taskJobRoleId))
      .map(r => r.name || r.id)
    if (roleMismatches.length > 0) {
      return res.status(400).json({
        error: `Role mismatch: this task belongs to another job role. Conflicts: ${roleMismatches.join(', ')}`
      })
    }
    if (mismatches.length > 0) {
      return res.status(400).json({
        error: `Level mismatch: task levels [${taskLevels.join(',')}] can only be assigned to staff at those levels. Conflicts: ${mismatches.join(', ')}`
      })
    }

    const createdAudits = []

    // Create one audit per staff member
    for (const sid of staffIds) {
      // If branch user, enforce staff belongs to their branch
      if (user && user.branchId) {
        const [chk] = await db.execute('SELECT 1 FROM staff WHERE id = ? AND branch_id = ?', [sid, user.branchId])
        if (chk.length === 0) {
          return res.status(403).json({ error: 'Cannot assign audits outside your branch' })
        }
      }
      
      // If date is provided, use it for created_at; otherwise use current date
      const auditDateStr = req.body.date || (month ? `${month}-01` : new Date().toISOString().split('T')[0])
      const createdAtForInsert = `${auditDateStr} 00:00:00`
      
      // Check if audit already exists for this staff/task in the selected month
      const auditMonthForCreate = monthKeyFromDateStr(auditDateStr)
      const [existing] = await db.execute(
        auditMonthForCreate
          ? `SELECT id FROM audits 
             WHERE staff_id = ? AND task_id = ? 
             AND DATE_FORMAT(COALESCE(audit_date, created_at), '%Y-%m') = ?`
          : `SELECT id FROM audits 
             WHERE staff_id = ? AND task_id = ? 
             AND DATE_FORMAT(COALESCE(audit_date, created_at), '%Y-%m-%d') = ?`,
        auditMonthForCreate
          ? [sid, task_id, auditMonthForCreate]
          : [sid, task_id, auditDateStr]
      )
      if (existing.length > 0) {
        // Skip if already exists for this date
        continue
      }
      
      const [result] = await db.execute(
        'INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
        [sid, category_id, subcategory_id, task_id, status, earnedPoints, createdAtForInsert]
      )

      // Update staff total points if completed
      if (status === 'completed') {
        await db.execute(
          'UPDATE staff SET total_points = total_points + ? WHERE id = ?',
          [earnedPoints, sid]
        )
        // Auto-check and award bonuses
        await checkAndAwardBonuses(sid)
      }

      createdAudits.push({
        id: result.insertId,
        staff_id: sid,
        category_id,
        subcategory_id,
        task_id,
        status,
        earned_points: earnedPoints
      })
    }

    if (createdAudits.length === 0) {
      return res.status(400).json({ 
        error: 'No audits created. All selected staff may already have audits for this task in the selected month.' 
      })
    }

    res.status(201).json({ 
      message: `Created ${createdAudits.length} audit assignment(s)`,
      audits: createdAudits 
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to create audit' })
  }
})

// Upload evidence photo only (no status change) — all matching audits for a task in a shop (rate-all mode)
router.patch(
  '/shop-task-photo',
  requirePermission('auditing.edit'),
  uploadAuditPhoto.single('audit_photo'),
  async (req, res) => {
    try {
      const user = getUserFromRequest(req)
      if (!user) return res.status(401).json({ error: 'Unauthorized' })
      if (!req.file) return res.status(400).json({ error: 'No image file' })

      const { date, shop_id, category_id, task_id } = req.body
      if (!date || !shop_id || !category_id || !task_id) {
        return res.status(400).json({ error: 'date, shop_id, category_id, and task_id are required' })
      }

      const finalAuditPhoto = `/uploads/audits/${req.file.filename}`

      const [currentUserRows] = await db.execute('SELECT username FROM users WHERE id = ?', [user.id])
      const currentUsername =
        currentUserRows.length > 0 ? currentUserRows[0].username : user.username || 'Unknown'

      const [tasks] = await db.execute('SELECT points, level, category_id, subcategory_id, job_role_id FROM tasks WHERE id = ?', [
        task_id
      ])
      if (tasks.length === 0) return res.status(404).json({ error: 'Task not found' })
      const taskRow = tasks[0]
      const taskLevel = Number(taskRow.level || 1)

      const effectiveBranchId = getBranchId(user)
      const isBranchUser = effectiveBranchId != null && Number(effectiveBranchId) !== 0

      const [shopStaff] = await db.execute(
        `SELECT s.id, s.branch_id
         FROM staff s
         JOIN staff_shops ss ON s.id = ss.staff_id
         WHERE ss.shop_id = ? AND ${findInSetLevel('CAST(s.current_level AS CHAR)', '?')} > 0 AND s.job_role_id <=> COALESCE(?, s.job_role_id)`,
        [shop_id, taskRow.level, taskRow.job_role_id ?? null]
      )

      if (shopStaff.length === 0) {
        return res.json({ message: 'No staff members found for this shop and level', updated: 0, audit_photo: finalAuditPhoto })
      }

      let updatedCount = 0

      for (const row of shopStaff) {
        if (isBranchUser && Number(row.branch_id) !== Number(effectiveBranchId)) continue

        const photoMonth = monthKeyFromDateStr(date)
        const [existing] = await db.execute(
          photoMonth
            ? `SELECT id, audit_photo FROM audits 
               WHERE staff_id = ? AND task_id = ? AND DATE_FORMAT(COALESCE(audit_date, created_at), '%Y-%m') = ?`
            : `SELECT id, audit_photo FROM audits 
               WHERE staff_id = ? AND task_id = ? AND DATE_FORMAT(COALESCE(audit_date, created_at), '%Y-%m-%d') = ?`,
          photoMonth ? [row.id, task_id, photoMonth] : [row.id, task_id, date]
        )

        if (existing.length > 0) {
          const audit = existing[0]
          try {
            await assertAuditChangeAllowed({
              staffId: row.id,
              auditDate: date,
              auditRow: audit,
              userId: user.id
            })
          } catch (e) {
            if (e.statusCode === 403) continue
            throw e
          }
          const oldPath = audit.audit_photo
          if (oldPath && oldPath !== finalAuditPhoto) {
            try {
              const full = path.join(__dirname, '..', oldPath)
              if (fs.existsSync(full)) fs.unlinkSync(full)
            } catch (err) {
              console.error('Error deleting old audit photo:', err)
            }
          }
          await db.execute(
            'UPDATE audits SET audit_photo = ?, audited_by_user_id = ?, last_audited_at = ?, shop_id = COALESCE(shop_id, ?) WHERE id = ?',
            [finalAuditPhoto, user.id, new Date(), await insertShopIdForStaff(db, row.id, shop_id), audit.id]
          )
          updatedCount++
        } else {
          const photoCreatedAt = `${String(date).slice(0, 10)} 00:00:00`
          await db.execute(
            `INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points, created_at, reviewed_at, audited_by_user_id, last_audited_at, audit_photo, audit_date, shop_id)
             VALUES (?, ?, ?, ?, 'pending', 0, ?, ?, ?, ?, ?, ?, ?)`,
            [
              row.id,
              taskRow.category_id,
              taskRow.subcategory_id,
              task_id,
              photoCreatedAt,
              new Date(),
              user.id,
              new Date(),
              finalAuditPhoto,
              String(date).slice(0, 10),
              await insertShopIdForStaff(db, row.id, shop_id)
            ]
          )
          updatedCount++
        }
      }

      return res.json({
        message: 'Evidence photo saved',
        updated: updatedCount,
        audit_photo: finalAuditPhoto,
        audited_by_user_id: user.id,
        audited_by_username: currentUsername,
        last_audited_at: new Date().toISOString()
      })
    } catch (error) {
      console.error(error)
      res.status(500).json({ error: 'Failed to save photo' })
    }
  }
)

// Upload evidence photo only for one audit (no status / points change)
router.patch('/:id/photo', requirePermission('auditing.edit'), uploadAuditPhoto.single('audit_photo'), async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    if (!user) return res.status(401).json({ error: 'Unauthorized' })
    if (!req.file) return res.status(400).json({ error: 'No image file' })

    const auditId = req.params.id
    const [audits] = await db.execute(
      `SELECT a.*, s.branch_id as staff_branch_id 
       FROM audits a 
       JOIN staff s ON a.staff_id = s.id 
       WHERE a.id = ?`,
      [auditId]
    )
    if (audits.length === 0) return res.status(404).json({ error: 'Audit not found' })

    const audit = audits[0]
    
    const auditDateForLock = formatAuditDate(audit.audit_date || audit.created_at)
    try {
      await assertAuditChangeAllowed({
        staffId: audit.staff_id,
        auditDate: auditDateForLock,
        auditRow: audit,
        userId: user.id
      })
    } catch (e) {
      if (e.statusCode === 403) return res.status(403).json({ error: e.message })
      throw e
    }

    // Month restriction removed to allow editing tasks from any month

    const effectiveBranchId = getBranchId(user)
    const isBranchUser = effectiveBranchId != null && Number(effectiveBranchId) !== 0
    if (isBranchUser && Number(audit.staff_branch_id) !== Number(effectiveBranchId)) {
      return res.status(403).json({ error: 'Forbidden' })
    }

    const oldPhoto = audit.audit_photo
    if (oldPhoto) {
      try {
        const oldPath = path.join(__dirname, '..', oldPhoto)
        if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath)
      } catch (err) {
        console.error('Error deleting old audit photo:', err)
      }
    }

    const finalAuditPhoto = `/uploads/audits/${req.file.filename}`
    await db.execute(
      'UPDATE audits SET audit_photo = ?, audited_by_user_id = ?, last_audited_at = ?, shop_id = COALESCE(shop_id, (SELECT MIN(ssf.shop_id) FROM staff_shops ssf WHERE ssf.staff_id = audits.staff_id)) WHERE id = ?',
      [finalAuditPhoto, user.id, new Date(), auditId]
    )

    const [currentUserRows] = await db.execute('SELECT username FROM users WHERE id = ?', [user.id])
    const currentUsername =
      currentUserRows.length > 0 ? currentUserRows[0].username : user.username || 'Unknown'

    const [updatedAudit] = await db.execute(
      `SELECT a.last_audited_at, u.username as audited_by_username 
       FROM audits a 
       LEFT JOIN users u ON a.audited_by_user_id = u.id 
       WHERE a.id = ?`,
      [auditId]
    )
    const row = updatedAudit[0] || {}

    return res.json({
      message: 'Evidence photo saved',
      audit_photo: finalAuditPhoto,
      audited_by_user_id: user.id,
      audited_by_username: row.audited_by_username || currentUsername,
      last_audited_at: row.last_audited_at || new Date().toISOString()
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to save photo' })
  }
})

// Update audit status
router.put('/:id', requirePermission('auditing.edit'), optionalAuditPhotoUpload, async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    if (!user) {
      return res.status(401).json({ error: 'Unauthorized' })
    }
    
    const { status: bodyStatus, audit_date, shop_id } = req.body
    let statusNorm = String(bodyStatus || '').trim().toLowerCase()
    if (statusNorm === 'incomplete') statusNorm = 'pending'
    if (statusNorm !== 'completed' && statusNorm !== 'pending') {
      return res.status(400).json({ error: 'status must be completed or pending' })
    }
    // Use the date string directly to avoid UTC midnight shifts
    const auditDateStr = audit_date || new Date().toISOString().split('T')[0]
    const auditDate = new Date(auditDateStr)
    const auditCompletedAtSql = `${auditDateStr} 00:00:00`
    
    // Get current user's username from database
    const [currentUserRows] = await db.execute('SELECT username FROM users WHERE id = ?', [user.id])
    const currentUsername = currentUserRows.length > 0 ? currentUserRows[0].username : (user.username || 'Unknown')
    
    console.log('🔄 PUT /audits/:id - Updating audit:', {
      auditId: req.params.id,
      status: statusNorm,
      userId: user.id,
      username: currentUsername,
      shopId: shop_id,
      auditDate: auditDateStr
    })
    
    // Verify user.id exists
    if (!user.id) {
      console.error('❌ User ID is missing from JWT token:', user)
      return res.status(401).json({ error: 'User ID not found in authentication token' })
    }
    
    // Get current audit
    const [audits] = await db.execute('SELECT * FROM audits WHERE id = ?', [req.params.id])
    if (audits.length === 0) {
      return res.status(404).json({ error: 'Audit not found' })
    }

    const audit = audits[0]
    const wasCompleted = String(audit.status || '').toLowerCase() === 'completed'
    const isNowCompleted = statusNorm === 'completed'

    const auditDateForLock = formatAuditDate(audit_date || audit.audit_date || audit.created_at)
    try {
      await assertAuditChangeAllowed({
        staffId: audit.staff_id,
        auditDate: auditDateForLock,
        auditRow: audit,
        userId: user.id
      })
    } catch (e) {
      if (e.statusCode === 403) return res.status(403).json({ error: e.message })
      throw e
    }

    // Get task points + level
    const [tasks] = await db.execute('SELECT level, points FROM tasks WHERE id = ?', [audit.task_id])
    if (tasks.length === 0) {
      return res.status(404).json({ error: 'Task not found' })
    }
    const taskLevel = Number(tasks[0].level || 0)
    const taskPoints = Number(tasks[0].points || 0)

    // Get staff and category info
    const [staffRows] = await db.execute('SELECT current_level, total_points, branch_id, job_role_id FROM staff WHERE id = ? LIMIT 1', [audit.staff_id])
    if (staffRows.length === 0) {
      return res.status(404).json({ error: 'Staff member not found' })
    }
    const staffLevel = Number(staffRows[0].current_level || 0)
    const prevTotalPoints = Number(staffRows[0].total_points || 0)
    const staffBranchId = staffRows[0].branch_id
    
    // Category flags for this audit's category (read by id only). Do not apply branch_id scope here:
    // scoped queries return no row when category.branch_id differs from the viewer's scope, which
    // incorrectly disables "rate all" / auto-approve even though the audit already references this category.
    let autoApproveAll = false
    let rateAllEmployees = false
    try {
      const [categoryRows] = await db.execute(
        'SELECT auto_approve_all_staff, COALESCE(rate_all_employees, 0) AS rate_all_employees FROM categories WHERE id = ?',
        [audit.category_id]
      )
      if (categoryRows.length > 0) {
        autoApproveAll = Number(categoryRows[0].auto_approve_all_staff || 0) === 1
        rateAllEmployees = Number(categoryRows[0].rate_all_employees) === 1
      }
    } catch (_) {
      try {
        const [fallbackRows] = await db.execute(
          'SELECT auto_approve_all_staff FROM categories WHERE id = ?',
          [audit.category_id]
        )
        if (fallbackRows.length > 0) {
          autoApproveAll = Number(fallbackRows[0].auto_approve_all_staff || 0) === 1
        }
      } catch (__) {
        // column may not exist
      }
      try {
        const [rateRows] = await db.execute(
          'SELECT COALESCE(rate_all_employees, 0) AS rate_all_employees FROM categories WHERE id = ?',
          [audit.category_id]
        )
        rateAllEmployees = rateRows.length > 0 && Number(rateRows[0].rate_all_employees) === 1
      } catch (___) {
        // column may not exist
      }
    }

    const rateAllShopScope = await resolveShopIdForRateAll(db, {
      shopIdFromBody: shop_id,
      audit,
      categoryId: audit.category_id
    })
    const resolvedShopId = rateAllShopScope.shopId
    const rateAllAllShops = rateAllShopScope.allShops

    // "Rate all employees" on the category: completing or reverting this task must update every
    // staff member in the resolved shop(s) (all levels). Otherwise only this audit row changes.
    const rateAllSystemWideStatusChange =
      rateAllEmployees &&
      (isNowCompleted || (statusNorm === 'pending' && wasCompleted))

    console.log('🧪 PUT /audits/:id - rate-all decision:', {
      auditId: req.params.id,
      audit_staff_id: audit.staff_id,
      audit_category_id: audit.category_id,
      audit_task_id: audit.task_id,
      staffBranchId,
      staffLevel,
      task_level: tasks[0].level,
      rateAllEmployees,
      wasCompleted,
      isNowCompleted,
      statusNorm,
      rateAllSystemWideStatusChange,
      resolvedShopId,
      rateAllAllShops
    })

    if (rateAllSystemWideStatusChange) {
      let finalAuditPhotoBw = audit.audit_photo
      if (req.file) {
        try {
          if (finalAuditPhotoBw) {
            const oldPath = path.join(__dirname, '..', finalAuditPhotoBw)
            if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath)
          }
        } catch (err) {
          console.error('Error deleting old audit photo:', err)
        }
        finalAuditPhotoBw = `/uploads/audits/${req.file.filename}`
      }

      try {
        const anchorAuditId = parseInt(req.params.id, 10)
        const stampShopId = rateAllAllShops ? null : resolvedShopId
        const rateAllResult = await completeAuditsForRateAllTask({
          user,
          auditDateStr,
          categoryId: audit.category_id,
          taskId: audit.task_id,
          status: statusNorm,
          finalAuditPhoto: finalAuditPhotoBw,
          shopId: stampShopId,
          allShops: rateAllAllShops,
          anchorStaffId: audit.staff_id,
          alwaysIncludeStaffIds: [audit.staff_id],
          anchorAuditId: Number.isFinite(anchorAuditId) && anchorAuditId > 0 ? anchorAuditId : null
        })
        const [updatedAuditRow] = await db.execute(
          `SELECT a.*, u.username as audited_by_username
           FROM audits a
           LEFT JOIN users u ON a.audited_by_user_id = u.id
           WHERE a.id = ?`,
          [req.params.id]
        )
        const uad = updatedAuditRow[0] || {}
        const earned = isNowCompleted ? taskPoints : 0
        const scopeLabel = rateAllAllShops
          ? 'all staff in all shops'
          : stampShopId != null
            ? 'all staff in shop'
            : 'all staff in the same shop(s) as the audited employee'
        return res.json({
          message: isNowCompleted
            ? `Audit updated as completed (${scopeLabel} for this task)`
            : `Audit updated as incomplete (${scopeLabel} for this task)`,
          auditId: Number(req.params.id),
          staff_id: audit.staff_id,
          shop_id: uad.shop_id ?? stampShopId,
          status: isNowCompleted ? 'completed' : 'pending',
          earned_points: earned,
          awardedBonus: null,
          autoApproved: false,
          audited_by_user_id: user.id,
          audited_by_username: uad.audited_by_username || currentUsername,
          audit_comment: uad.audit_comment ?? null,
          last_audited_at: uad.last_audited_at || new Date().toISOString(),
          all_staff_updated: rateAllResult.updated,
          scope: rateAllAllShops ? 'all_shops' : stampShopId != null ? 'shop' : 'shop_peers',
          shop_scope_id: stampShopId
        })
      } catch (e) {
        if (e.statusCode === 404) {
          return res.status(404).json({ error: e.message })
        }
        throw e
      }
    }

    // Handle status changes: completed and pending
    if (isNowCompleted) {
      // Complete audit, add points, and award at most ONE bonus for THIS task completion
      const earnedPoints = taskPoints
      const newTotalPoints = prevTotalPoints + (wasCompleted ? 0 : taskPoints) // Only add points if wasn't completed before

      // Handle audit photo if present
      let finalAuditPhoto = audit.audit_photo
      if (req.file) {
        // Delete old photo if exists
        try {
          if (finalAuditPhoto) {
            const oldPath = path.join(__dirname, '..', finalAuditPhoto)
            if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath)
          }
        } catch (err) {
          console.error('Error deleting old audit photo:', err)
        }
        finalAuditPhoto = `/uploads/audits/${req.file.filename}`
      }

      const updateResult = await db.execute(
        'UPDATE audits SET status = ?, earned_points = ?, completed_at = ?, reviewed_at = ?, audited_by_user_id = ?, last_audited_at = ?, audit_photo = ?, shop_id = COALESCE(?, shop_id, (SELECT MIN(ssf.shop_id) FROM staff_shops ssf WHERE ssf.staff_id = audits.staff_id)), audit_date = ? WHERE id = ?',
        ['completed', earnedPoints, auditCompletedAtSql, new Date(), user.id, new Date(), finalAuditPhoto, await shopIdForStaff(db, audit.staff_id, shop_id), auditDateStr, req.params.id]
      )
      
      console.log(`✅ Updated audit ${req.params.id} with audited_by_user_id=${user.id}, affectedRows=${updateResult[0].affectedRows}`)
      
      // Verify the update
      const [verifyAudit] = await db.execute('SELECT audited_by_user_id, last_audited_at FROM audits WHERE id = ?', [req.params.id])
      console.log(`🔍 Verification - audited_by_user_id: ${verifyAudit[0]?.audited_by_user_id}, last_audited_at: ${verifyAudit[0]?.last_audited_at}`)
      
      // Adjust points: if was completed before, we already have the points, so no change needed
      // If wasn't completed before, add points now
      if (!wasCompleted) {
        await db.execute('UPDATE staff SET total_points = total_points + ? WHERE id = ?', 
          [taskPoints, audit.staff_id])
      }
      
      // Log the audit change
      await db.execute(
        `INSERT INTO audit_logs (audit_id, staff_id, task_id, category_id, old_status, new_status, audited_by_user_id, audit_date) 
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [audit.id, audit.staff_id, audit.task_id, audit.category_id, audit.status, 'completed', user.id, auditDateStr]
      )
      
      // Auto-approve for all staff in the same branch if category has auto_approve_all_staff enabled
      if (autoApproveAll && staffBranchId) {
        // Get all other staff in the same branch with the same level
        const [otherStaff] = await db.execute(
          'SELECT id FROM staff WHERE branch_id = ? AND id != ? AND current_level = ? AND job_role_id <=> ?',
          [staffBranchId, audit.staff_id, staffLevel, staffRows[0].job_role_id ?? null]
        )
        
        for (const otherStaffMember of otherStaff) {
          const otherStaffId = otherStaffMember.id
          
          // Check if audit already exists for this task in the selected month only
          const auditMonthForPeer = monthKeyFromDateStr(auditDateStr)
          if (auditMonthForPeer) {
            const [existingAudit] = await db.execute(
              `SELECT id, status, locked_session_id FROM audits
               WHERE staff_id = ? AND task_id = ?
               AND DATE_FORMAT(COALESCE(audit_date, created_at), '%Y-%m') = ?`,
              [otherStaffId, audit.task_id, auditMonthForPeer]
            )

            if (existingAudit.length > 0) {
              // Update existing audit (not when it is locked by a closed session)
              const existing = existingAudit[0]
              if (existing.status !== 'completed' && existing.locked_session_id == null) {
                await db.execute(
                  'UPDATE audits SET status = ?, earned_points = ?, completed_at = ?, reviewed_at = ?, audited_by_user_id = ?, last_audited_at = ?, shop_id = COALESCE(?, shop_id, (SELECT MIN(ssf.shop_id) FROM staff_shops ssf WHERE ssf.staff_id = audits.staff_id)), audit_date = ? WHERE id = ?',
                  ['completed', taskPoints, auditCompletedAtSql, new Date(), user.id, new Date(), await shopIdForStaff(db, otherStaffId, shop_id), auditDateStr, existing.id]
                )
                
                // Update staff points
                await db.execute('UPDATE staff SET total_points = total_points + ? WHERE id = ?', 
                  [taskPoints, otherStaffId])
                
                // Log the auto-approval
                await db.execute(
                  `INSERT INTO audit_logs (audit_id, staff_id, task_id, category_id, old_status, new_status, audited_by_user_id, audit_date, notes) 
                   VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                  [existing.id, otherStaffId, audit.task_id, audit.category_id, existing.status, 'completed', user.id, auditDateStr, 'Auto-approved: Category has auto-approve enabled']
                )
                
                // Check and award bonuses
                await checkAndAwardBonuses(otherStaffId)
              }
            } else {
              // Create new audit assignment
              const [newAudit] = await db.execute(
                'INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points, created_at, completed_at, reviewed_at, audited_by_user_id, last_audited_at, shop_id, audit_date) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
                [otherStaffId, audit.category_id, audit.subcategory_id, audit.task_id, 'completed', taskPoints, audit.created_at || auditDate, auditDate, new Date(), user.id, new Date(), await insertShopIdForStaff(db, otherStaffId, shop_id), auditDateStr]
              )
              
              // Update staff points
              await db.execute('UPDATE staff SET total_points = total_points + ? WHERE id = ?', 
                [taskPoints, otherStaffId])
              
              // Log the auto-approval
              await db.execute(
                `INSERT INTO audit_logs (audit_id, staff_id, task_id, category_id, old_status, new_status, audited_by_user_id, audit_date, notes) 
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
                [newAudit.insertId, otherStaffId, audit.task_id, audit.category_id, null, 'completed', user.id, auditDateStr, 'Auto-approved: Category has auto-approve enabled']
              )
              
              // Check and award bonuses
              await checkAndAwardBonuses(otherStaffId)
            }
          }
        }
      }

      // Bonus selection for this task:
      // pick the highest tier that is crossed by this completion: (prevTotal, newTotal]
      let awardedBonus = null
      const [bonuses] = await db.execute('SELECT * FROM bonuses ORDER BY points_required ASC')
      const crossed = bonuses
        .filter(b => Number(b.points_required || 0) > prevTotalPoints && Number(b.points_required || 0) <= newTotalPoints)
        .sort((a, b) => Number(b.points_required || 0) - Number(a.points_required || 0))
      if (crossed.length > 0) {
        const candidate = crossed[0]
        const [existing] = await db.execute(
          'SELECT 1 FROM earned_bonuses WHERE staff_id = ? AND bonus_id = ? LIMIT 1',
          [audit.staff_id, candidate.id]
        )
        if (existing.length === 0) {
          await db.execute(
            'INSERT INTO earned_bonuses (staff_id, bonus_id, points_at_earning) VALUES (?, ?, ?)',
            [audit.staff_id, candidate.id, newTotalPoints]
          )
          await db.execute('UPDATE audits SET bonus_id = ? WHERE id = ?', [candidate.id, req.params.id])
          awardedBonus = { id: candidate.id, name: candidate.name, reward: candidate.reward, points_required: candidate.points_required }
        }
      }
      
      // Get the updated audit with username for response
      const [updatedAudit] = await db.execute(
        `SELECT a.*, u.username as audited_by_username 
         FROM audits a 
         LEFT JOIN users u ON a.audited_by_user_id = u.id 
         WHERE a.id = ?`,
        [req.params.id]
      )
      
      const updatedAuditData = updatedAudit[0] || {}
      const responseUsername = updatedAuditData.audited_by_username || currentUsername
      
      console.log(`✅ Response - audited_by_user_id: ${user.id}, audited_by_username: ${responseUsername}`)
      
      return res.json({
        message: 'Audit updated as completed',
        auditId: Number(req.params.id),
        staff_id: audit.staff_id,
        shop_id: updatedAuditData.shop_id,
        status: 'completed',
        earned_points: earnedPoints,
        awardedBonus,
        autoApproved: autoApproveAll,
        audited_by_user_id: user.id,
        audited_by_username: responseUsername,
        last_audited_at: updatedAuditData.last_audited_at || new Date().toISOString()
      })
    } else {
      // Changing to pending/incomplete status
      // Remove points only if this row actually earned them (not carried-forward display)
      if (wasCompleted && Number(audit.earned_points || 0) > 0) {
        await db.execute('UPDATE staff SET total_points = total_points - ? WHERE id = ?', 
          [audit.earned_points, audit.staff_id])
      }
      
      // Handle audit photo if present
      let finalAuditPhoto = audit.audit_photo
      if (req.file) {
        // Delete old photo if exists
        try {
          if (finalAuditPhoto) {
            const oldPath = path.join(__dirname, '..', finalAuditPhoto)
            if (fs.existsSync(oldPath)) fs.unlinkSync(oldPath)
          }
        } catch (err) {
          console.error('Error deleting old audit photo:', err)
        }
        finalAuditPhoto = `/uploads/audits/${req.file.filename}`
      }

      const updateResult = await db.execute(
        'UPDATE audits SET status = ?, earned_points = ?, completed_at = ?, reviewed_at = ?, audited_by_user_id = ?, last_audited_at = ?, audit_photo = ?, shop_id = COALESCE(?, shop_id, (SELECT MIN(ssf.shop_id) FROM staff_shops ssf WHERE ssf.staff_id = audits.staff_id)), audit_date = ? WHERE id = ?',
        ['pending', 0, null, new Date(), user.id, new Date(), finalAuditPhoto, await shopIdForStaff(db, audit.staff_id, shop_id), auditDateStr, req.params.id]
      )
      
      console.log(`✅ Updated audit ${req.params.id} to pending with audited_by_user_id=${user.id}, affectedRows=${updateResult[0].affectedRows}`)
      
      // Verify the update
      const [verifyAudit] = await db.execute('SELECT audited_by_user_id, last_audited_at FROM audits WHERE id = ?', [req.params.id])
      console.log(`🔍 Verification - audited_by_user_id: ${verifyAudit[0]?.audited_by_user_id}, last_audited_at: ${verifyAudit[0]?.last_audited_at}`)
      
      // Log the audit change
      await db.execute(
        `INSERT INTO audit_logs (audit_id, staff_id, task_id, category_id, old_status, new_status, audited_by_user_id, audit_date) 
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        [audit.id, audit.staff_id, audit.task_id, audit.category_id, audit.status, 'pending', user.id, auditDateStr]
      )
      
      // Get the updated audit with username for response
      const [updatedAudit] = await db.execute(
        `SELECT a.*, u.username as audited_by_username 
         FROM audits a 
         LEFT JOIN users u ON a.audited_by_user_id = u.id 
         WHERE a.id = ?`,
        [req.params.id]
      )
      
      const updatedAuditData = updatedAudit[0] || {}
      const responseUsername = updatedAuditData.audited_by_username || currentUsername
      
      console.log(`✅ Response - audited_by_user_id: ${user.id}, audited_by_username: ${responseUsername}`)
      
      return res.json({
        message: 'Audit updated as incomplete',
        auditId: Number(req.params.id),
        staff_id: audit.staff_id,
        shop_id: updatedAuditData.shop_id,
        status: 'pending',
        earned_points: 0,
        awardedBonus: null,
        audited_by_user_id: user.id,
        audited_by_username: responseUsername,
        last_audited_at: updatedAuditData.last_audited_at || new Date().toISOString()
      })
    }
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to update audit' })
  }
})

// Delete audit
router.delete('/:id', requirePermission('auditing.delete'), async (req, res) => {
  try {
    // Get audit before deleting to update staff points
    const [audits] = await db.execute('SELECT * FROM audits WHERE id = ?', [req.params.id])
    if (audits.length > 0 && audits[0].status === 'completed') {
      await db.execute(
        'UPDATE staff SET total_points = total_points - ? WHERE id = ?',
        [audits[0].earned_points, audits[0].staff_id]
      )
    }

    await db.execute('DELETE FROM audits WHERE id = ?', [req.params.id])
    res.json({ message: 'Audit deleted successfully' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to delete audit' })
  }
})


// Update all audits for a specific task in a shop (Rate All mode)
router.post('/complete-for-shop', requirePermission('auditing.edit'), optionalAuditPhotoUpload, async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    if (!user) return res.status(401).json({ error: 'Unauthorized' })

    const { date, shop_id, category_id, task_id, status, staff_id, audit_id } = req.body
    console.log('📮 POST /audits/complete-for-shop body:', {
      date,
      shop_id,
      category_id,
      task_id,
      status,
      staff_id,
      audit_id,
      has_file: Boolean(req.file)
    })
    let statusNormPost = String(status || '').trim().toLowerCase()
    if (statusNormPost === 'incomplete') statusNormPost = 'pending'
    if (statusNormPost !== 'completed' && statusNormPost !== 'pending') {
      return res.status(400).json({ error: 'status must be completed or pending' })
    }
    const auditDateStr = date || new Date().toISOString().split('T')[0]
    const auditDate = new Date(auditDateStr)

    let finalAuditPhoto = null
    if (req.file) {
      finalAuditPhoto = `/uploads/audits/${req.file.filename}`
    }

    const shopIdNum = parseInt(shop_id, 10)
    const categoryIdNum = parseInt(category_id, 10)
    const taskIdNum = parseInt(task_id, 10)
    if (!Number.isFinite(shopIdNum) || shopIdNum <= 0) {
      return res.status(400).json({ error: 'Valid shop_id is required' })
    }
    if (!Number.isFinite(categoryIdNum) || categoryIdNum <= 0) {
      return res.status(400).json({ error: 'Valid category_id is required' })
    }
    if (!Number.isFinite(taskIdNum) || taskIdNum <= 0) {
      return res.status(400).json({ error: 'Valid task_id is required' })
    }

    const [taskCatRows] = await db.execute('SELECT category_id FROM tasks WHERE id = ?', [taskIdNum])
    if (!taskCatRows.length) {
      return res.status(404).json({ error: 'Task not found' })
    }
    const taskCategoryId = Number(taskCatRows[0].category_id)
    if (taskCategoryId !== categoryIdNum) {
      return res.status(400).json({ error: 'category_id does not match the task\'s category' })
    }

    let categoryRateAll = false
    try {
      const [catRows] = await db.execute(
        'SELECT COALESCE(rate_all_employees, 0) AS rate_all_employees FROM categories WHERE id = ?',
        [categoryIdNum]
      )
      categoryRateAll = catRows.length > 0 && Number(catRows[0].rate_all_employees) === 1
    } catch (_) {
      categoryRateAll = false
    }
    if (!categoryRateAll) {
      return res.status(400).json({
        error:
          'complete-for-shop is only allowed for categories with "Rate all employees" enabled. Use PUT /audits/:id for a single staff audit.'
      })
    }

    const scopeStaff = staff_id != null && String(staff_id).trim() !== '' ? parseInt(staff_id, 10) : NaN

    let postAnchorAuditId = null
    if (audit_id != null && String(audit_id).trim() !== '') {
      const aid = parseInt(audit_id, 10)
      if (Number.isFinite(aid) && aid > 0) {
        const [ar] = await db.execute('SELECT staff_id, task_id FROM audits WHERE id = ? LIMIT 1', [aid])
        if (ar.length > 0 && Number(ar[0].task_id) === taskIdNum) {
          const rowStaff = Number(ar[0].staff_id)
          if (!Number.isFinite(scopeStaff) || scopeStaff <= 0 || rowStaff === scopeStaff) {
            postAnchorAuditId = aid
          }
        }
      }
    }

    const result = await completeAuditsForShopTask({
      user,
      auditDateStr,
      auditDate,
      shopId: shopIdNum,
      categoryId: categoryIdNum,
      taskId: taskIdNum,
      status: statusNormPost,
      finalAuditPhoto,
      alwaysIncludeStaffIds: Number.isFinite(scopeStaff) && scopeStaff > 0 ? [scopeStaff] : [],
      branchScopeStaffId: Number.isFinite(scopeStaff) && scopeStaff > 0 ? scopeStaff : null,
      includeBranchAuditPeers: true,
      anchorAuditId: postAnchorAuditId
    })

    res.json({
      message: 'Shop audits updated successfully',
      updated: result.updated,
      audit_photo: result.audit_photo
    })
  } catch (error) {
    console.error(error)
    if (error.statusCode === 404) {
      return res.status(404).json({ error: error.message })
    }
    res.status(500).json({ error: 'Failed to update shop audits' })
  }
})

module.exports = router