const express = require('express')
const { AsyncLocalStorage } = require('async_hooks')
const router = express.Router()
const db = require('../config/database')
const jwt = require('jsonwebtoken')
const { requirePermission, requireAnyPermission, requireAuthenticated } = require('../middleware/permissionMiddleware')
const { getBranchId } = require('../utils/categoryScope')
const { findInSetLevel } = require('../utils/sqlCollateLevel')
const {
  getAuditDayOpen,
  closeAuditSession,
  setAuditDayOpen,
  loadAuditDayOpenMap,
  loadAuditSessionMap,
  formatAuditDate,
  assertAuditChangeAllowed,
  enrichAuditRowWithDayStatus
} = require('../utils/auditDayStatus')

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

/** Same `tasks.branch_id` rules as GET /reports/staff-tasks and GET /audits (viewer token). */
function viewerTaskVisibilityClause(tableAlias, user) {
  const userBranchId = getBranchId(user)
  const isSuperAdminToken =
    user &&
    (Number(user.roleId) === 1 ||
      (user.role && String(user.role).toLowerCase().includes('super admin')) ||
      // no branch (login token) = Super Admin scope, as in tasks/categories
      (Object.prototype.hasOwnProperty.call(user, 'branchId') && user.branchId == null))
  if (isSuperAdminToken) {
    return { sql: ` AND ${tableAlias}.branch_id IS NULL`, params: [] }
  }
  if (userBranchId != null && Number(userBranchId) !== 0) {
    return {
      sql: `
        AND (
          (
            ${tableAlias}.branch_id IS NULL
            AND NOT EXISTS (
              SELECT 1 FROM tasks override_task
              WHERE override_task.branch_id = ?
                AND override_task.parent_task_id = ${tableAlias}.id
            )
          )
          OR ${tableAlias}.branch_id = ?
        )
      `,
      params: [userBranchId, userBranchId]  
    }
  }
  return { sql: ' AND 1=0', params: [] }
}

/**
 * "Auditing Report" page mode (query real_shops=1, see router.use below): the same report
 * endpoints, but every audit stays under the shop where it was really done (audits.shop_id),
 * and staff rows show each assigned shop instead of an empty-shop row. Reports page is unaffected.
 */
const reportModeStore = new AsyncLocalStorage()
function isRealShopMode() {
  return reportModeStore.getStore()?.realShops === true
}

/**
 * Shop an audit row is reported under. Normally the row's own shop_id; but when the row was
 * saved without a shop, or under a shop the staff member is not assigned to (staff_shops, as in
 * Staff Management), it is reported under the staff's first assigned shop (lowest shop id).
 * Data is unchanged. In real-shop mode (Auditing Report page) the shop is always an assigned
 * shop as well, but a line outside the assigned shops goes to the assigned shop of that day.
 */
function reportShopSql(aAlias) {
  if (isRealShopMode()) {
    // Real-shop mode (Auditing Report): only assigned shops (staff_shops) are ever reported.
    //  a) the line's own shop when it is assigned to the staff member;
    //  b) otherwise (unassigned shop or no shop): the single assigned shop the staff member was
    //     audited in that same day (completed, auditor or completed_at set), if exactly one;
    //  c) otherwise: the lowest-id assigned shop (as on the Reports page);
    //  d) staff with no assigned shop: the line's own shop (as on the Reports page).
    // Rule b only looks at lines stamped with an assigned shop, so placeholder lines (no shop,
    // never audited) can never match; they are also excluded explicitly.
    const x = `nsx_${aAlias}`
    const dayOf = (al) => `COALESCE(${al}.audit_date, DATE(COALESCE(${al}.completed_at, ${al}.created_at)))`
    return `CASE
      WHEN NOT EXISTS (SELECT 1 FROM staff_shops ${x}_d WHERE ${x}_d.staff_id = ${aAlias}.staff_id)
        THEN ${aAlias}.shop_id
      WHEN EXISTS (SELECT 1 FROM staff_shops ${x}_a WHERE ${x}_a.staff_id = ${aAlias}.staff_id AND ${x}_a.shop_id = ${aAlias}.shop_id)
        THEN ${aAlias}.shop_id
      ELSE COALESCE((
        SELECT ${x}_day.shop_id FROM (
          SELECT ${x}.staff_id, ${dayOf(x)} AS day_of, MIN(${x}.shop_id) AS shop_id
          FROM audits ${x}
          INNER JOIN staff_shops ${x}_s ON ${x}_s.staff_id = ${x}.staff_id AND ${x}_s.shop_id = ${x}.shop_id
          WHERE (${x}.status = 'completed' OR ${x}.audited_by_user_id IS NOT NULL OR ${x}.completed_at IS NOT NULL)
            AND NOT (${x}.status <=> 'pending' AND ${x}.shop_id IS NULL
              AND ${x}.audited_by_user_id IS NULL AND ${x}.completed_at IS NULL)
          GROUP BY ${x}.staff_id, day_of
          HAVING COUNT(DISTINCT ${x}.shop_id) = 1
        ) ${x}_day
        WHERE ${x}_day.staff_id = ${aAlias}.staff_id AND ${x}_day.day_of = ${dayOf(aAlias)}
      ), (SELECT MIN(${x}_c.shop_id) FROM staff_shops ${x}_c WHERE ${x}_c.staff_id = ${aAlias}.staff_id))
    END`
  }
  return `COALESCE((
      SELECT MIN(rs.shop_id) FROM staff_shops rs
      WHERE rs.staff_id = ${aAlias}.staff_id
      HAVING COALESCE(SUM(rs.shop_id = ${aAlias}.shop_id), 0) = 0
    ), ${aAlias}.shop_id)`
}

/**
 * Real-shop mode only: leave out untouched placeholder audit lines (created automatically
 * when the audit screen is opened, never audited). Returns '' outside real-shop mode.
 */
function realShopSkipPlaceholderSql(aAlias) {
  if (!isRealShopMode()) return ''
  return ` AND NOT (${aAlias}.status <=> 'pending' AND ${aAlias}.shop_id IS NULL
    AND ${aAlias}.audited_by_user_id IS NULL AND ${aAlias}.completed_at IS NULL)`
}

/**
 * Shop filter on staff rows: staff assigned to the shop (staff_shops). Same in real-shop mode,
 * where only assigned shops are reported (see reportShopSql).
 */
function staffShopFilterSql(staffAlias, shopId) {
  const assigned = `EXISTS (SELECT 1 FROM staff_shops ss WHERE ss.staff_id = ${staffAlias}.id AND ss.shop_id = ?)`
  return { sql: ` AND ${assigned}`, params: [shopId] }
}

/**
 * Tasks that belong to a shop report: category linked to shop, shop category id,
 * rate-all flag, or any audit row stamped with this shop for this staff member.
 */
function shopTaskPoolClause(taskAlias, categoryAlias, staffIdExpr, shopId) {
  if (shopId == null || !Number.isFinite(Number(shopId)) || Number(shopId) <= 0) {
    return { sql: '', params: [] }
  }
  const sid = Number(shopId)
  return {
    sql: ` AND (
      EXISTS (SELECT 1 FROM category_shops cs_p WHERE cs_p.category_id = ${taskAlias}.category_id AND cs_p.shop_id = ?)
      OR ${categoryAlias}.id = ?
      OR COALESCE(${categoryAlias}.rate_all_employees, 0) = 1
      OR EXISTS (
        SELECT 1 FROM audits ax
        WHERE ax.staff_id = ${staffIdExpr}
          AND ax.task_id = ${taskAlias}.id
          AND ${reportShopSql('ax')} = ?
      )
    )`,
    params: [sid, sid, sid]
  }
}

/**
 * An audit counts for a shop only when that visit was stamped with the shop.
 * Rate-all tasks stay in the shop's task pool, but a completion recorded at
 * another shop must not be copied onto this shop's row.
 */
function shopCompletedAuditClause(aAlias, shopId) {
  if (shopId == null || !Number.isFinite(Number(shopId)) || Number(shopId) <= 0) {
    return { sql: '', params: [] }
  }
  return {
    sql: ` AND ${reportShopSql(aAlias)} = ?`,
    params: [Number(shopId)]
  }
}

function reportRowKey(staffId, reportDate, shopId) {
  const shop = shopId == null || shopId === '' ? 'none' : String(shopId)
  return `${staffId}_${reportDate || 'none'}_${shop}`
}

/**
 * Monthly Reports rows shared with "Share" (Staff report access) appear in the Staff Auditing
 * Report and in the staff member's own report; all other rows are left out.
 * One entry per row: staff / date / shop / auditor. shop_id 0 = row without a shop.
 * auditor_id 0 = older entry made before rows were split per auditor: covers every auditor
 * row of that staff / date / shop.
 */
let reportRowVisibilityEnsured = false
async function ensureReportRowVisibilityTable() {
  if (reportRowVisibilityEnsured) return
  await db.execute(`
    CREATE TABLE IF NOT EXISTS report_row_visibility (
      staff_id INT NOT NULL,
      report_date DATE NOT NULL,
      shop_id INT NOT NULL DEFAULT 0,
      auditor_id INT NOT NULL DEFAULT 0,
      shown TINYINT(1) NOT NULL DEFAULT 0,
      updated_by_user_id INT NULL,
      updated_at DATETIME NULL,
      PRIMARY KEY (staff_id, report_date, shop_id, auditor_id),
      KEY idx_report_row_visibility_date (report_date)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `)
  // Older table without auditor_id: add it and make it part of the primary key
  const [cols] = await db.execute(
    `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'report_row_visibility' AND COLUMN_NAME = 'auditor_id'`
  )
  if (Number(cols[0]?.cnt || 0) === 0) {
    await db.execute(
      `ALTER TABLE report_row_visibility
         ADD COLUMN auditor_id INT NOT NULL DEFAULT 0 AFTER shop_id,
         DROP PRIMARY KEY,
         ADD PRIMARY KEY (staff_id, report_date, shop_id, auditor_id)`
    )
  }
  reportRowVisibilityEnsured = true
}

/** Keys of every shared row: "<reportRowKey>_u<auditor_id>" (auditor_id 0 = whole staff / date / shop). */
async function loadShownReportRowKeys() {
  await ensureReportRowVisibilityTable()
  const [rows] = await db.execute(
    "SELECT staff_id, DATE_FORMAT(report_date, '%Y-%m-%d') AS report_date, shop_id, auditor_id FROM report_row_visibility WHERE shown = 1"
  )
  return new Set(
    rows.map(
      (r) =>
        `${reportRowKey(r.staff_id, r.report_date, Number(r.shop_id) === 0 ? null : r.shop_id)}_u${Number(r.auditor_id) || 0}`
    )
  )
}

/** True when this report row (staff / date / shop / auditor) is shared. */
function isReportRowShown(shownKeys, staffId, reportDate, shopId, auditorId) {
  if (!reportDate) return false
  const base = reportRowKey(staffId, reportDate, shopId)
  const auditor = auditorId != null ? Number(auditorId) : 0
  return shownKeys.has(`${base}_u${auditor}`) || shownKeys.has(`${base}_u0`)
}

function formatYmd(d) {
  if (d == null) return null
  if (d instanceof Date) {
    const y = d.getFullYear()
    const m = String(d.getMonth() + 1).padStart(2, '0')
    const day = String(d.getDate()).padStart(2, '0')
    return `${y}-${m}-${day}`
  }
  const s = String(d)
  return s.length >= 10 ? s.slice(0, 10) : s
}

/**
 * Include every audit session calendar day (audit_day_status) in the report,
 * even when the main stats query only surfaced other dates for that staff member.
 */
async function mergeAuditSessionDaysIntoReport(
  finalResults,
  {
    month,
    formatReportDate,
    effectiveStartDate,
    effectiveEndDate,
    effectiveBranchId,
    isSuperAdmin,
    effectiveShopId,
    level,
    viewerCtx,
    effectiveCategoryId,
    monthlyVisT2,
    poolT2
  }
) {
  const existingKeys = new Set(
    finalResults.filter((r) => r.report_date).map((r) => `${r.id}_${r.report_date}`)
  )

  let daySql = `
    SELECT ads.staff_id, ads.audit_date
    FROM audit_day_status ads
    INNER JOIN staff s ON s.id = ads.staff_id
    WHERE DATE_FORMAT(ads.audit_date, '%Y-%m') = ?
  `
  const dayParams = [month]

  if (effectiveStartDate && effectiveEndDate) {
    daySql += ' AND ads.audit_date BETWEEN ? AND ?'
    dayParams.push(effectiveStartDate, effectiveEndDate)
  }

  if (effectiveBranchId != null && Number(effectiveBranchId) !== 0) {
    daySql += ' AND s.branch_id = ?'
    dayParams.push(effectiveBranchId)
  } else if (isSuperAdmin) {
    daySql += ' AND s.branch_id IS NULL'
  }

  if (effectiveShopId) {
    const dayShopFilter = staffShopFilterSql('s', effectiveShopId, month)
    daySql += dayShopFilter.sql
    dayParams.push(...dayShopFilter.params)
  }

  if (level) {
    daySql += ' AND s.current_level = ?'
    dayParams.push(parseInt(level, 10))
  }

  if (viewerCtx != null) {
    // Staff login: only their own rows (GET /monthly then keeps only the shared ones)
    daySql += ' AND s.id = ?'
    dayParams.push(viewerCtx.staffId)
  }

  let dayRows = []
  try {
    ;[dayRows] = await db.execute(daySql, dayParams)
  } catch (err) {
    console.warn('mergeAuditSessionDaysIntoReport:', err.message)
    return finalResults
  }

  const missing = []
  for (const row of dayRows) {
    const dateStr = formatReportDate(row.audit_date)
    if (!dateStr) continue
    const key = `${row.staff_id}_${dateStr}`
    if (!existingKeys.has(key)) {
      missing.push({ staff_id: row.staff_id, audit_date: dateStr })
      existingKeys.add(key)
    }
  }

  if (!missing.length) return finalResults

  const staffIds = [...new Set(missing.map((m) => m.staff_id))]
  const staffPlaceholders = staffIds.map(() => '?').join(',')
  // One row per shop the day's audits were done in (shop resolved by reportShopSql, as in the
  // main report query), so these rows never show an empty Shop when the audits have one.
  const splitByShop = true

  let countSql = `
    SELECT
       a.staff_id,
       DATE_FORMAT(COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))), '%Y-%m-%d') AS audit_day,
       ${splitByShop ? `${reportShopSql('a')} AS merge_shop_id,` : ''}
       a.audited_by_user_id AS merge_auditor_id,
       COUNT(DISTINCT CASE WHEN a.status = 'completed' THEN a.task_id END) AS completed_tasks,
       COUNT(DISTINCT CASE
         WHEN COALESCE(a.status, 'pending') != 'completed'
           AND (a.last_audited_at IS NOT NULL OR a.audited_by_user_id IS NOT NULL)
         THEN a.task_id
       END) AS incomplete_tasks
     FROM audits a
     WHERE DATE_FORMAT(COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))), '%Y-%m') = ?
       AND a.staff_id IN (${staffPlaceholders})
       ${realShopSkipPlaceholderSql('a')}
  `
  const countParams = [month, ...staffIds]
  if (effectiveShopId) {
    countSql += ` AND ${reportShopSql('a')} = ?`
    countParams.push(effectiveShopId)
  }
  // One row per auditor as well (each user who audited that day gets their own row)
  countSql += splitByShop
    ? ' GROUP BY a.staff_id, audit_day, merge_shop_id, a.audited_by_user_id'
    : ' GROUP BY a.staff_id, audit_day, a.audited_by_user_id'
  const [countRows] = await db.execute(countSql, countParams)
  if (splitByShop) {
    for (const c of countRows) c.shop_id = c.merge_shop_id
    // Shop names (shops only, same as the main report's shop join)
    const shopIds = [...new Set(countRows.map((c) => c.shop_id).filter((v) => v != null).map(Number))]
    const nameById = new Map()
    if (shopIds.length) {
      const [names] = await db.execute(
        `SELECT id, name FROM categories WHERE id IN (${shopIds.map(() => '?').join(',')}) AND (is_shop = 1 OR is_shop = true)`,
        shopIds
      )
      for (const n of names) nameById.set(Number(n.id), n.name)
    }
    for (const c of countRows) c.shop_name = c.shop_id != null ? nameById.get(Number(c.shop_id)) || null : null
  }

  // staff_day -> list of count rows (one per shop in real-shop mode, a single row otherwise)
  const countMap = new Map()
  for (const c of countRows) {
    const day = formatReportDate(c.audit_day)
    if (!day) continue
    const key = `${c.staff_id}_${day}`
    if (!countMap.has(key)) countMap.set(key, [])
    countMap.get(key).push(c)
  }

  const [staffRows] = await db.execute(
    `SELECT 
      s.id,
      s.name as staff_name,
      s.designation,
      s.current_level,
      s.is_paid,
      s.branch_id,
      s.joining_date,
      s.report_start_date,
      s.report_end_date,
      b.name as branch_name,
      COALESCE(lm.audit_points, 0) as reward_amount,
      (
        SELECT COUNT(DISTINCT t2.id) 
        FROM tasks t2 
        LEFT JOIN category_shops cs2 ON t2.category_id = cs2.category_id 
        LEFT JOIN categories cat2 ON t2.category_id = cat2.id
        WHERE ${findInSetLevel('CAST(s.current_level AS CHAR)', 't2.level')} > 0 AND (t2.job_role_id IS NULL OR t2.job_role_id = s.job_role_id) 
        AND (? IS NULL OR t2.category_id = ?)
        ${poolT2.sql}
        ${monthlyVisT2.sql}
      ) as unique_tasks_in_level,
      CASE
        WHEN lm_next.id IS NOT NULL AND lm.upgrade_after_value > 0 AND COALESCE(s.level_since, s.joining_date) IS NOT NULL THEN
          GREATEST(0, DATEDIFF(
            CASE lm.upgrade_after_unit
              WHEN 'days' THEN DATE_ADD(COALESCE(s.level_since, s.joining_date), INTERVAL lm.upgrade_after_value DAY)
              WHEN 'years' THEN DATE_ADD(COALESCE(s.level_since, s.joining_date), INTERVAL lm.upgrade_after_value YEAR)
              ELSE DATE_ADD(COALESCE(s.level_since, s.joining_date), INTERVAL lm.upgrade_after_value MONTH)
            END,
            CURDATE()
          ))
        ELSE NULL
      END as days_until_promotion
    FROM staff s
    LEFT JOIN branches b ON s.branch_id = b.id
    LEFT JOIN job_role_levels lm ON lm.job_role_id = s.job_role_id AND lm.level_number = s.current_level
    LEFT JOIN job_role_levels lm_next ON lm_next.job_role_id = s.job_role_id AND lm_next.level_number = s.current_level + 1
    WHERE s.id IN (${staffPlaceholders})`,
    [
      effectiveCategoryId,
      effectiveCategoryId,
      ...poolT2.params,
      ...monthlyVisT2.params,
      ...staffIds
    ]
  )

  const staffMap = new Map(staffRows.map((s) => [Number(s.id), s]))
  const merged = []
  const staffWithAddedRows = new Set()

  for (const { staff_id, audit_date } of missing) {
    const staff = staffMap.get(Number(staff_id))
    if (!staff) continue

    const countList = countMap.get(`${staff_id}_${audit_date}`) || [
      { completed_tasks: 0, incomplete_tasks: 0 }
    ]
    for (const counts of countList) {
    const dailyPool = Number(staff.unique_tasks_in_level || 0)
    const rawCompleted = Number(counts.completed_tasks || 0)
    const rawIncomplete = Number(counts.incomplete_tasks || 0)
    // An opened day with no scored audits is not a second result row.
    if (rawCompleted === 0 && rawIncomplete === 0) continue
    const totalCompletions = dailyPool > 0 ? Math.min(rawCompleted, dailyPool) : rawCompleted
    const incompleteTasks = dailyPool > 0 ? Math.min(rawIncomplete, dailyPool) : rawIncomplete
    const rewardAmount = Number(staff.reward_amount || 0)
    const auditedTasks = totalCompletions + incompleteTasks
    const bonusEarned = dailyPool > 0 ? (rewardAmount * totalCompletions) / dailyPool : 0

    merged.push({
      ...staff,
      shop_id: splitByShop ? (counts.shop_id != null ? Number(counts.shop_id) : null) : effectiveShopId || null,
      shop_name: splitByShop ? counts.shop_name || null : null,
      auditor_id: counts.merge_auditor_id != null ? Number(counts.merge_auditor_id) : null,
      completed_tasks: totalCompletions,
      incomplete_tasks: incompleteTasks,
      audited_tasks: auditedTasks,
      total_tasks: dailyPool,
      report_date: audit_date,
      bonus_earned: bonusEarned.toFixed(2)
    })
    staffWithAddedRows.add(Number(staff_id))
    }
  }

  // A staff member who now has a dated row no longer needs the "no activity" (no date) row
  const kept = finalResults.filter(
    (r) => !(r.report_date == null && staffWithAddedRows.has(Number(r.id)))
  )
  merged.unshift(...kept)

  merged.sort((a, b) => {
    const ad = a.report_date || ''
    const bd = b.report_date || ''
    if (ad !== bd) return bd.localeCompare(ad)
    return String(a.staff_name || '').localeCompare(String(b.staff_name || ''))
  })

  return merged
}

/** True when calendar month `YYYY-MM` overlaps [start, end] inclusive (DATE strings). */
function monthOverlapsReportWindow(monthStr, start, end) {
  if (!monthStr || !/^\d{4}-\d{2}$/.test(monthStr) || !start || !end) return false
  const s = formatYmd(start)
  const e = formatYmd(end)
  if (!s || !e) return false
  const [y, m] = monthStr.split('-').map(Number)
  const lastDay = new Date(y, m, 0).getDate()
  const monthStart = `${monthStr}-01`
  const monthEnd = `${monthStr}-${String(lastDay).padStart(2, '0')}`
  return s <= monthEnd && e >= monthStart
}

/** Staff row linked to this login: `{ staffId, branchId }` or null. */
async function getViewerStaffBranchContext(user) {
  if (!user || user.id == null) return null
  try {
    const [rows] = await db.execute('SELECT id, branch_id FROM staff WHERE user_id = ? LIMIT 1', [user.id])
    if (!rows.length) return null
    const id = Number(rows[0].id)
    if (!Number.isFinite(id) || id <= 0) return null
    return { staffId: id, branchId: rows[0].branch_id ?? null }
  } catch {
    return null
  }
}

async function getStaffIdLinkedToUser(user) {
  const ctx = await getViewerStaffBranchContext(user)
  return ctx ? ctx.staffId : null
}

/**
 * When the requester is a staff login: may only load their own report data,
 * and only for months covered by their `report_*` share window.
 */
async function enforceStaffReportScope(req, staffId, month) {
  const user = getUserFromRequest(req)
  if (!user || user.id == null) return
  const viewerCtx = await getViewerStaffBranchContext(user)
  if (viewerCtx == null) return

  if (Number(staffId) !== Number(viewerCtx.staffId)) {
    const err = new Error('Forbidden')
    err.statusCode = 403
    throw err
  }

  const [targetRows] = await db.execute('SELECT id FROM staff WHERE id = ?', [staffId])
  if (!targetRows.length) {
    const err = new Error('Staff member not found')
    err.statusCode = 404
    throw err
  }

  // Allowed when at least one of their report rows in this month is shared ("Share" per row)
  await ensureReportRowVisibilityTable()
  const [sharedRows] = await db.execute(
    `SELECT 1 FROM report_row_visibility
     WHERE staff_id = ? AND shown = 1 AND DATE_FORMAT(report_date, '%Y-%m') = ?
     LIMIT 1`,
    [staffId, String(month || '').slice(0, 7)]
  )
  if (!sharedRows.length) {
    const err = new Error('Report not shared for this month')
    err.statusCode = 403
    throw err
  }
}

// Auditing Report page: any report request with real_shops=1 runs in real-shop mode
// (see isRealShopMode). Without it, every endpoint behaves exactly as before.
router.use((req, res, next) => {
  if (String(req.query?.real_shops || '') === '1') return reportModeStore.run({ realShops: true }, next)
  return next()
})

// Access window for staff logins: driven by `staff.report_start_date` / `report_end_date`
// and optional shop list from `staff_shops`.
router.get('/access-window', requireAuthenticated, async (req, res) => {
  try {
    const user = req.user || getUserFromRequest(req)
    if (!user || !user.id) {
      return res.status(401).json({ error: 'Unauthorized' })
    }

    let staffRows = []
    try {
      const [rows] = await db.execute(
        'SELECT id, report_start_date, report_end_date FROM staff WHERE user_id = ? LIMIT 1',
        [user.id]
      )
      staffRows = rows || []
    } catch (e) {
      return res.json({
        restricted: false,
        start_date: null,
        end_date: null,
        shop_ids: []
      })
    }

    if (!staffRows.length) {
      return res.json({
        restricted: false,
        start_date: null,
        end_date: null,
        shop_ids: []
      })
    }

    const row = staffRows[0]
    const start = row.report_start_date != null ? formatYmd(row.report_start_date) : null
    const end = row.report_end_date != null ? formatYmd(row.report_end_date) : null
    const restricted = Boolean(start && end)

    let shopIds = []
    try {
      const [shops] = await db.execute('SELECT shop_id FROM staff_shops WHERE staff_id = ? ORDER BY shop_id ASC', [
        row.id
      ])
      shopIds = (shops || []).map((r) => Number(r.shop_id)).filter((n) => Number.isFinite(n) && n > 0)
    } catch {
      shopIds = []
    }

    return res.json({
      restricted,
      start_date: start,
      end_date: end,
      shop_ids: shopIds
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch access window' })
  }
})

// Show / hide one Monthly Reports row (staff + date + shop) in the Staff Auditing Report.
router.patch('/row-visibility', requirePermission('reports.view'), async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    if (!user || !user.id) return res.status(401).json({ error: 'Unauthorized' })

    const [linked] = await db.execute('SELECT id FROM staff WHERE user_id = ? LIMIT 1', [user.id]).catch(() => [[]])
    if (linked.length > 0) {
      return res.status(403).json({ error: 'Staff accounts cannot change the Staff Auditing Report' })
    }

    const { staff_id, report_date, shop_id, auditor_id, shown } = req.body || {}
    const staffId = parseInt(staff_id, 10)
    if (!Number.isFinite(staffId) || staffId <= 0) return res.status(400).json({ error: 'Invalid staff_id' })
    const reportDate = String(report_date || '').slice(0, 10)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(reportDate)) return res.status(400).json({ error: 'report_date (YYYY-MM-DD) is required' })
    const shopId = shop_id == null || shop_id === '' ? 0 : parseInt(shop_id, 10)
    if (!Number.isFinite(shopId) || shopId < 0) return res.status(400).json({ error: 'Invalid shop_id' })
    // One report row per auditor; 0 = row without an auditor
    const auditorId = auditor_id == null || auditor_id === '' ? 0 : parseInt(auditor_id, 10)
    if (!Number.isFinite(auditorId) || auditorId < 0) return res.status(400).json({ error: 'Invalid auditor_id' })

    const [targetRows] = await db.execute('SELECT branch_id FROM staff WHERE id = ?', [staffId])
    if (!targetRows.length) return res.status(404).json({ error: 'Staff member not found' })
    const userBranchId = getBranchId(user)
    const isSuperAdmin = userBranchId == null || Number(userBranchId) === 0
    if (!isSuperAdmin && Number(targetRows[0].branch_id) !== Number(userBranchId)) {
      return res.status(403).json({ error: 'Forbidden' })
    }

    await ensureReportRowVisibilityTable()
    const shownFlag = shown === true || shown === 1 || shown === '1' || shown === 'true' ? 1 : 0
    await db.execute(
      `INSERT INTO report_row_visibility (staff_id, report_date, shop_id, auditor_id, shown, updated_by_user_id, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, NOW())
       ON DUPLICATE KEY UPDATE shown = VALUES(shown), updated_by_user_id = VALUES(updated_by_user_id), updated_at = NOW()`,
      [staffId, reportDate, shopId, auditorId, shownFlag, user.id]
    )
    if (!shownFlag) {
      // Unsharing this row also ends an older whole-day entry, so only the rows still wanted stay shared
      await db.execute(
        `UPDATE report_row_visibility SET shown = 0, updated_by_user_id = ?, updated_at = NOW()
         WHERE staff_id = ? AND report_date = ? AND shop_id = ? AND auditor_id = 0 AND shown = 1`,
        [user.id, staffId, reportDate, shopId]
      )
    }
    res.json({ staff_id: staffId, report_date: reportDate, shop_id: shopId || null, auditor_id: auditorId || null, shown: shownFlag === 1 })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to update row visibility' })
  }
})

// Share or unshare monthly report access with a staff member (sets / clears report_* dates).
router.patch('/staff/:staffId/report-share', requirePermission('reports.view'), async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    if (!user || !user.id) return res.status(401).json({ error: 'Unauthorized' })

    const staffId = parseInt(req.params.staffId, 10)
    if (!Number.isFinite(staffId) || staffId <= 0) {
      return res.status(400).json({ error: 'Invalid staff id' })
    }

    let linked = []
    try {
      const [rows] = await db.execute('SELECT id FROM staff WHERE user_id = ? LIMIT 1', [user.id])
      linked = rows || []
    } catch {
      linked = []
    }
    if (linked.length > 0) {
      return res.status(403).json({ error: 'Staff accounts cannot change report sharing' })
    }

    const { action, month, branch_id: branchIdBody } = req.body || {}
    const actionNorm = String(action || '').trim().toLowerCase()
    if (actionNorm !== 'share' && actionNorm !== 'unshare') {
      return res.status(400).json({ error: 'action must be share or unshare' })
    }

    const userBranchId = getBranchId(user)
    const isSuperAdmin = userBranchId == null || Number(userBranchId) === 0

    const [targetRows] = await db.execute('SELECT id, branch_id FROM staff WHERE id = ?', [staffId])
    if (!targetRows.length) return res.status(404).json({ error: 'Staff member not found' })
    const target = targetRows[0]

    if (isSuperAdmin) {
      const branchIdStr =
        branchIdBody !== undefined && branchIdBody !== null ? String(branchIdBody).trim() : ''
      const hasBranch =
        branchIdStr !== '' && branchIdStr !== 'undefined' && branchIdStr !== 'null' && branchIdStr !== '0'
      const effectiveBranchId = hasBranch ? parseInt(branchIdStr, 10) : null
      if (hasBranch) {
        if (!Number.isFinite(effectiveBranchId) || effectiveBranchId <= 0) {
          return res.status(400).json({ error: 'Invalid branch_id' })
        }
        if (Number(target.branch_id) !== effectiveBranchId) {
          return res.status(403).json({ error: 'Staff is not in the selected branch' })
        }
      } else if (target.branch_id != null) {
        return res.status(403).json({ error: 'Staff is outside super-admin default scope' })
      }
    } else {
      if (Number(target.branch_id) !== Number(userBranchId)) {
        return res.status(403).json({ error: 'Forbidden' })
      }
    }

    if (actionNorm === 'unshare') {
      await db.execute('UPDATE staff SET report_start_date = NULL, report_end_date = NULL WHERE id = ?', [staffId])
      return res.json({ message: 'Report access removed', staff_id: staffId, report_start_date: null, report_end_date: null })
    }

    const monthStr = String(month || '').trim()
    if (!/^\d{4}-\d{2}$/.test(monthStr)) {
      return res.status(400).json({ error: 'month (YYYY-MM) is required to share' })
    }
    const [y, mo] = monthStr.split('-').map(Number)
    const lastDay = new Date(y, mo, 0).getDate()
    const startSql = `${monthStr}-01`
    const endSql = `${monthStr}-${String(lastDay).padStart(2, '0')}`

    await db.execute('UPDATE staff SET report_start_date = ?, report_end_date = ? WHERE id = ?', [
      startSql,
      endSql,
      staffId
    ])

    return res.json({
      message: 'Report shared with staff',
      staff_id: staffId,
      report_start_date: startSql,
      report_end_date: endSql
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to update report sharing' })
  }
})

// Close auditing for a staff member on a specific audit day (sessions cannot be reopened)
router.patch('/audit-day-status', requireAnyPermission('reports.view', 'auditing.edit'), async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    if (!user) return res.status(401).json({ error: 'Unauthorized' })

    const staffId = parseInt(req.body?.staff_id, 10)
    const auditDate = formatAuditDate(req.body?.audit_date)
    const action = String(req.body?.action || '').trim().toLowerCase()

    if (!Number.isFinite(staffId) || staffId <= 0) {
      return res.status(400).json({ error: 'staff_id is required' })
    }
    if (!auditDate || !/^\d{4}-\d{2}-\d{2}$/.test(auditDate)) {
      return res.status(400).json({ error: 'audit_date (YYYY-MM-DD) is required' })
    }
    if (action !== 'open' && action !== 'close') {
      return res.status(400).json({ error: 'action must be open or close' })
    }
    if (action === 'open') {
      return res.status(409).json({
        error: 'Closed audit sessions cannot be reopened. Start a new audit day instead.'
      })
    }

    const userBranchId = getBranchId(user)
    const isSuperAdmin = userBranchId == null || Number(userBranchId) === 0
    const [targetRows] = await db.execute('SELECT id, branch_id FROM staff WHERE id = ?', [staffId])
    if (!targetRows.length) return res.status(404).json({ error: 'Staff member not found' })
    const target = targetRows[0]

    if (!isSuperAdmin && Number(target.branch_id) !== Number(userBranchId)) {
      return res.status(403).json({ error: 'Forbidden' })
    }

    // Closes only this day; other open days of the staff stay open
    const result = await closeAuditSession(staffId, auditDate, user.id)
    return res.json({
      message: `Audit day closed (${auditDate}) — tasks audited on this day are now read-only`,
      ...result,
      status: 'CLOSED',
      is_open: false
    })
  } catch (error) {
    console.error(error)
    res.status(error.statusCode || 500).json({ error: error.message || 'Failed to update audit day status' })
  }
})

/**
 * Per staff / day / shop rows for the Monthly Reports page, each with its bonus_earned
 * (level reward × completed / day pool). Shared with GET /staff-performance so both pages
 * show the same bonus.
 */
/**
 * Real-shop mode only (Auditing Report page):
 * - a staff member's "no activity" row (no date, no shop) is replaced by one such row per
 *   assigned shop, so it never shows an empty Shop;
 * - an assigned shop that has no row in the month is still listed (no date, nothing audited).
 * Like the existing "no activity" rows, these rows are left out when a date range is set.
 */
async function addAssignedShopRows(rows, { effectiveShopId, effectiveStartDate }) {
  const staffIds = [...new Set(rows.map((r) => Number(r.id)))]
  if (staffIds.length === 0) return rows
  const [assigned] = await db.execute(
    `SELECT ss.staff_id, ss.shop_id, c.name AS shop_name
     FROM staff_shops ss
     LEFT JOIN categories c ON c.id = ss.shop_id
     WHERE ss.staff_id IN (${staffIds.map(() => '?').join(',')})
     ORDER BY ss.staff_id, c.name`,
    staffIds
  )
  const shopsByStaff = new Map()
  for (const a of assigned) {
    if (effectiveShopId && Number(a.shop_id) !== Number(effectiveShopId)) continue
    const sid = Number(a.staff_id)
    if (!shopsByStaff.has(sid)) shopsByStaff.set(sid, [])
    shopsByStaff.get(sid).push(a)
  }

  // Staff with assigned shops: drop the empty-shop "no activity" row (replaced below)
  const kept = rows.filter((r) => !(r.report_date == null && r.shop_id == null && shopsByStaff.has(Number(r.id))))
  if (effectiveStartDate) return kept

  const added = []
  for (const [sid, shops] of shopsByStaff) {
    const staffRows = rows.filter((r) => Number(r.id) === sid)
    const base = staffRows[0]
    if (!base) continue
    const shopsWithRow = new Set(staffRows.filter((r) => r.shop_id != null).map((r) => String(r.shop_id)))
    for (const shop of shops) {
      if (shopsWithRow.has(String(shop.shop_id))) continue
      added.push({
        ...base,
        shop_id: Number(shop.shop_id),
        shop_name: shop.shop_name,
        report_date: null,
        completed_tasks: 0,
        incomplete_tasks: 0,
        audited_tasks: 0,
        bonus_earned: '0.00'
      })
    }
  }
  return [...kept, ...added]
}

async function buildMonthlyReportRows(
  user,
  { month, level, effectiveBranchId, isSuperAdmin, effectiveShopId, effectiveCategoryId, effectiveStartDate, effectiveEndDate }
) {
  const statsDateRangeSql = effectiveStartDate
    ? ` AND COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))) BETWEEN ? AND ?`
    : ''
  const statsDateRangeParams = effectiveStartDate ? [effectiveStartDate, effectiveEndDate] : []

  const monthlyVisT2 = viewerTaskVisibilityClause('t2', user)
  const monthlyVisT = viewerTaskVisibilityClause('t', user)

  const poolT2 = shopTaskPoolClause('t2', 'cat2', 's.id', effectiveShopId)
  const poolT = shopTaskPoolClause('t', 'c', 's_audit.id', effectiveShopId)
  const completedShop = shopCompletedAuditClause('a', effectiveShopId)

  // One row per staff member per calendar day (within the month) where they have audit activity,
  // plus one row per staff with no activity in the month (report_date NULL) for visibility.
  let query = `
    SELECT 
      s.id,
      s.name as staff_name,
      s.designation,
      s.current_level,
      s.is_paid,
      s.branch_id,
      s.joining_date,
      s.report_start_date,
      s.report_end_date,
      b.name as branch_name,
      stats.shop_id,
      shp.name as shop_name,
      stats.auditor_id,
      COALESCE(lm.audit_points, 0) as reward_amount,
      stats.completed_tasks,
      stats.incomplete_tasks,
      stats.report_date,
      (
        SELECT COUNT(DISTINCT t2.id) 
        FROM tasks t2 
        LEFT JOIN category_shops cs2 ON t2.category_id = cs2.category_id 
        LEFT JOIN categories cat2 ON t2.category_id = cat2.id
        WHERE ${findInSetLevel('CAST(s.current_level AS CHAR)', 't2.level')} > 0 AND (t2.job_role_id IS NULL OR t2.job_role_id = s.job_role_id) 
        AND (? IS NULL OR t2.category_id = ?)
        ${poolT2.sql}
        ${monthlyVisT2.sql}
      ) as unique_tasks_in_level,
      CASE
        WHEN lm_next.id IS NOT NULL AND lm.upgrade_after_value > 0 AND COALESCE(s.level_since, s.joining_date) IS NOT NULL THEN
          GREATEST(0, DATEDIFF(
            CASE lm.upgrade_after_unit
              WHEN 'days' THEN DATE_ADD(COALESCE(s.level_since, s.joining_date), INTERVAL lm.upgrade_after_value DAY)
              WHEN 'years' THEN DATE_ADD(COALESCE(s.level_since, s.joining_date), INTERVAL lm.upgrade_after_value YEAR)
              ELSE DATE_ADD(COALESCE(s.level_since, s.joining_date), INTERVAL lm.upgrade_after_value MONTH)
            END,
            CURDATE()
          ))
        ELSE NULL
      END as days_until_promotion
    FROM staff s
    LEFT JOIN (
       SELECT 
          a.staff_id, 
          COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))) as report_date,
          ${reportShopSql('a')} as shop_id,
          a.audited_by_user_id as auditor_id,
          COUNT(DISTINCT CASE WHEN a.status = 'completed' THEN a.task_id END) as completed_tasks,
          COUNT(DISTINCT CASE
            WHEN COALESCE(a.status, 'pending') != 'completed'
              AND (a.last_audited_at IS NOT NULL OR a.audited_by_user_id IS NOT NULL)
            THEN a.task_id
          END) as incomplete_tasks,
          MAX(COALESCE(a.last_audited_at, a.completed_at, a.created_at)) as last_activity_at
       FROM audits a
       INNER JOIN staff s_audit ON s_audit.id = a.staff_id
       JOIN tasks t ON a.task_id = t.id
       JOIN categories c ON t.category_id = c.id
       WHERE DATE_FORMAT(COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))), '%Y-%m') = ?
         ${statsDateRangeSql}
         AND (
           a.status = 'completed'
           OR a.last_audited_at IS NOT NULL
           OR a.audited_by_user_id IS NOT NULL
         )
         ${realShopSkipPlaceholderSql('a')}
         -- Every audited task counts (the Auditing screen offers tasks of all levels);
         -- the bonus below still only counts tasks of the staff member's level
         AND (? IS NULL OR t.category_id = ?)
         ${poolT.sql}
         ${completedShop.sql}
         ${monthlyVisT.sql}
       GROUP BY a.staff_id, report_date, ${reportShopSql('a')}, a.audited_by_user_id
       HAVING completed_tasks > 0 OR incomplete_tasks > 0
    ) stats ON s.id = stats.staff_id
    LEFT JOIN branches b ON s.branch_id = b.id
    LEFT JOIN categories shp ON stats.shop_id = shp.id AND (shp.is_shop = 1 OR shp.is_shop = true)
    LEFT JOIN job_role_levels lm ON lm.job_role_id = s.job_role_id AND lm.level_number = s.current_level
    LEFT JOIN job_role_levels lm_next ON lm_next.job_role_id = s.job_role_id AND lm_next.level_number = s.current_level + 1
    WHERE 1=1
  `

  const params = [
    effectiveCategoryId,
    effectiveCategoryId,
    ...poolT2.params,
    ...monthlyVisT2.params,
    month,
    ...statsDateRangeParams,
    effectiveCategoryId,
    effectiveCategoryId,
    ...poolT.params,
    ...completedShop.params,
    ...monthlyVisT.params
  ]

  // Branch filter: branch user = their branch; Super Admin with branch_id in query = that branch; Super Admin without = staff where branch_id IS NULL
  if (effectiveBranchId != null && Number(effectiveBranchId) !== 0) {
    query += ' AND s.branch_id = ?'
    params.push(effectiveBranchId)
  } else if (isSuperAdmin) {
    query += ' AND s.branch_id IS NULL'
  }

  // Shop filter: staff assigned to this shop (EXISTS avoids duplicate rows from staff_shops);
  // real-shop mode also keeps staff audited in this shop (see staffShopFilterSql)
  if (effectiveShopId) {
    const mainShopFilter = staffShopFilterSql('s', effectiveShopId, month)
    query += mainShopFilter.sql
    params.push(...mainShopFilter.params)
  }

  // Level filter
  if (level) {
    query += ' AND s.current_level = ?'
    params.push(parseInt(level))
  }

  const viewerCtx = await getViewerStaffBranchContext(user)
  if (viewerCtx != null) {
    // Staff login: only their own rows (GET /monthly then keeps only the shared ones)
    query += ' AND s.id = ?'
    params.push(viewerCtx.staffId)
  }

  query += `
    ORDER BY stats.report_date IS NULL ASC, stats.report_date DESC, s.name ASC
  `

  const [results] = await db.execute(query, params)

  const formatReportDate = (d) => {
    if (d == null) return null
    if (d instanceof Date) {
      // Use local date components instead of toISOString to avoid UTC shifts
      const year = d.getFullYear();
      const month = String(d.getMonth() + 1).padStart(2, '0');
      const day = String(d.getDate()).padStart(2, '0');
      return `${year}-${month}-${day}`;
    }
    const s = String(d)
    return s.length >= 10 ? s.slice(0, 10) : s
  }

  const rangeFilteredResults =
    effectiveStartDate && effectiveEndDate
      ? results.filter((row) => {
          if (row.report_date == null) return false
          const d = formatReportDate(row.report_date)
          return d && d >= effectiveStartDate && d <= effectiveEndDate
        })
      : results

  let finalResults = rangeFilteredResults.map((row) => {
    const dailyPool = Number(row.unique_tasks_in_level || 0)
    const rawCompleted = Number(row.completed_tasks || 0)
    const rawIncomplete = Number(row.incomplete_tasks || 0)
    // Completed must not exceed the day's eligible task pool (same level + shop scope)
    const totalCompletions = dailyPool > 0 ? Math.min(rawCompleted, dailyPool) : rawCompleted
    const incompleteTasks = dailyPool > 0 ? Math.min(rawIncomplete, dailyPool) : rawIncomplete
    const rewardAmount = Number(row.reward_amount || 0)
    // Per audit day: target is one day’s task pool (not whole month rolled up)
    const totalTasksForRow = dailyPool
    const auditedTasks = totalCompletions + incompleteTasks
    const bonusEarned = dailyPool > 0 ? (rewardAmount * totalCompletions) / dailyPool : 0

    return {
      ...row,
      report_date: formatReportDate(row.report_date),
      completed_tasks: totalCompletions,
      incomplete_tasks: incompleteTasks,
      audited_tasks: auditedTasks,
      total_tasks: totalTasksForRow,
      bonus_earned: bonusEarned.toFixed(2)
    }
  })

  finalResults = await mergeAuditSessionDaysIntoReport(finalResults, {
    month,
    formatReportDate,
    effectiveStartDate,
    effectiveEndDate,
    effectiveBranchId,
    isSuperAdmin,
    effectiveShopId,
    level,
    viewerCtx,
    effectiveCategoryId,
    monthlyVisT2,
    poolT2
  })

  if (isRealShopMode()) {
    finalResults = await addAssignedShopRows(finalResults, { effectiveShopId, effectiveStartDate })
  }

  // Monthly bonus: one level reward per month. Audit days continue each other, so a task
  // only earns the first time it is completed in the month; re-audits on later days add nothing.
  // Each day's bonus_earned = reward × (new tasks that day) / pool, capped so the month total ≤ reward.
  const bonusStaffIds = [...new Set(finalResults.filter((r) => r.report_date).map((r) => Number(r.id)))]
  if (bonusStaffIds.length > 0) {
    const [firstRows] = await db.execute(
      `SELECT
         a.staff_id,
         a.task_id,
         COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))) as report_date,
         ${reportShopSql('a')} as shop_id,
         a.audited_by_user_id as auditor_id
       FROM audits a
       INNER JOIN staff s_audit ON s_audit.id = a.staff_id
       JOIN tasks t ON a.task_id = t.id
       JOIN categories c ON t.category_id = c.id
       WHERE a.staff_id IN (${bonusStaffIds.map(() => '?').join(',')})
         AND a.status = 'completed'
         ${realShopSkipPlaceholderSql('a')}
         AND DATE_FORMAT(COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))), '%Y-%m') = ?
         ${statsDateRangeSql}
         AND ${findInSetLevel('CAST(s_audit.current_level AS CHAR)', 't.level')} > 0 AND (t.job_role_id IS NULL OR t.job_role_id = s_audit.job_role_id)
         AND (? IS NULL OR t.category_id = ?)
         ${poolT.sql}
         ${completedShop.sql}
         ${monthlyVisT.sql}
       ORDER BY report_date ASC, a.id ASC`,
      [
        ...bonusStaffIds,
        month,
        ...statsDateRangeParams,
        effectiveCategoryId,
        effectiveCategoryId,
        ...poolT.params,
        ...completedShop.params,
        ...monthlyVisT.params
      ]
    )

    // Rows are per staff / day / shop / auditor: key "shop|auditor"
    const shopAuditorKey = (shopId, auditorId) =>
      `${shopId == null ? 'none' : String(shopId)}|${auditorId == null ? 'none' : String(auditorId)}`

    // staff -> date -> shop|auditor -> count of tasks first completed there
    const seenTasks = new Set()
    const newTasks = new Map()
    // staff -> date -> shop|auditor -> completed tasks of the staff's level (new or repeat)
    const levelTasks = new Map()
    for (const fr of firstRows) {
      const lvDayKey = `${fr.staff_id}_${formatReportDate(fr.report_date)}`
      const lvShopKey = shopAuditorKey(fr.shop_id, fr.auditor_id)
      if (!levelTasks.has(lvDayKey)) levelTasks.set(lvDayKey, new Map())
      const lvByShop = levelTasks.get(lvDayKey)
      if (!lvByShop.has(lvShopKey)) lvByShop.set(lvShopKey, new Set())
      lvByShop.get(lvShopKey).add(Number(fr.task_id))
    }
    for (const fr of firstRows) {
      const taskKey = `${fr.staff_id}_${fr.task_id}`
      if (seenTasks.has(taskKey)) continue
      seenTasks.add(taskKey)
      const dayKey = `${fr.staff_id}_${formatReportDate(fr.report_date)}`
      const shopKey = shopAuditorKey(fr.shop_id, fr.auditor_id)
      if (!newTasks.has(dayKey)) newTasks.set(dayKey, new Map())
      const byShop = newTasks.get(dayKey)
      byShop.set(shopKey, (byShop.get(shopKey) || 0) + 1)
    }

    const usedByStaff = new Map()
    const bonusSoFarByStaff = new Map()
    const ordered = finalResults
      .filter((r) => r.report_date)
      .sort((a, b) => String(a.report_date).localeCompare(String(b.report_date)))
    // staff + day -> shops that have their own row that day
    const shopsWithOwnRow = new Map()
    for (const r of ordered) {
      if (r.shop_id == null) continue
      const dayKey = `${r.id}_${r.report_date}`
      if (!shopsWithOwnRow.has(dayKey)) shopsWithOwnRow.set(dayKey, new Set())
      shopsWithOwnRow.get(dayKey).add(shopAuditorKey(r.shop_id, r.auditor_id))
    }
    // Value for this row from a day map (shop|auditor -> number)
    const pickForRow = (byShop, row) => {
      if (!byShop) return 0
      if (row.shop_id == null) {
        // Session-day row without a shop: takes that day's tasks (same auditor) from shops
        // that have no row of their own that day (those rows already count them — no double counting)
        const ownRows = shopsWithOwnRow.get(`${row.id}_${row.report_date}`)
        const auditorPart = `|${row.auditor_id == null ? 'none' : String(row.auditor_id)}`
        let total = 0
        for (const [shopKey, v] of byShop) {
          if (!shopKey.endsWith(auditorPart)) continue
          if (!ownRows || !ownRows.has(shopKey)) total += v
        }
        return total
      }
      return byShop.get(shopAuditorKey(row.shop_id, row.auditor_id)) || 0
    }
    for (const row of ordered) {
      const dayKey = `${row.id}_${row.report_date}`
      const count = pickForRow(newTasks.get(dayKey), row)
      const lvByShop = levelTasks.get(dayKey)
      const levelCount = pickForRow(
        lvByShop ? new Map([...lvByShop].map(([k, set]) => [k, set.size])) : null,
        row
      )
      const pool = Number(row.total_tasks || 0)
      const used = usedByStaff.get(row.id) || 0
      const counted = pool > 0 ? Math.max(0, Math.min(count, pool - used)) : 0
      usedByStaff.set(row.id, used + counted)
      row.new_tasks = counted
      row.month_tasks = used + counted
      // This row's own completed tasks split: repeats of the staff's level (no bonus again)
      // and tasks of another level (never bonus)
      row.repeat_tasks = Math.max(0, levelCount - counted)
      row.other_level_tasks = Math.max(0, Number(row.completed_tasks || 0) - levelCount)
      const reward = Number(row.reward_amount || 0)
      const increment = pool > 0 ? (reward * counted) / pool : 0
      const bonusSoFar = (bonusSoFarByStaff.get(row.id) || 0) + increment
      bonusSoFarByStaff.set(row.id, bonusSoFar)
      // bonus_increment: what this day adds (summed for monthly totals).
      // bonus_earned: month-to-date bonus for all unique tasks completed up to this day (shown per row).
      row.bonus_increment = increment.toFixed(2)
      row.bonus_earned = bonusSoFar.toFixed(2)
    }
  }

  return finalResults
}

// Monthly Reports - Calculate rewards based on level and task completion
// Query params: month (YYYY-MM), level (optional)
router.get('/monthly', requirePermission('reports.view'), async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    const { month, level, branch_id, shop_id, category_id, start_date, end_date } = req.query

    if (!month || !/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ error: 'month (YYYY-MM) is required' })
    }

    const startDateRaw = start_date != null ? String(start_date).trim() : ''
    const endDateRaw = end_date != null ? String(end_date).trim() : ''
    const hasStart = /^\d{4}-\d{2}-\d{2}$/.test(startDateRaw)
    const hasEnd = /^\d{4}-\d{2}-\d{2}$/.test(endDateRaw)
    let effectiveStartDate = null
    let effectiveEndDate = null

    if (hasStart || hasEnd) {
      if (!hasStart || !hasEnd) {
        return res.status(400).json({ error: 'Both start_date and end_date (YYYY-MM-DD) are required for a date range' })
      }
      if (startDateRaw > endDateRaw) {
        return res.status(400).json({ error: 'start_date must be on or before end_date' })
      }
      const [y, mo] = month.split('-').map(Number)
      const monthStart = `${month}-01`
      const monthEnd = `${month}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`
      if (startDateRaw < monthStart || endDateRaw > monthEnd) {
        return res.status(400).json({ error: 'Date range must fall within the selected month' })
      }
      effectiveStartDate = startDateRaw
      effectiveEndDate = endDateRaw
    }

    // Branch isolation: Super Admin (no branch in JWT) can see own scope (branch_id NULL) or pick a branch; branch users see only their branch
    let effectiveBranchId = null
    const userBranchId = getBranchId(user)
    const isSuperAdmin = userBranchId == null || Number(userBranchId) === 0

    if (isSuperAdmin) {
      // Super Admin: optional branch_id in query to view a specific branch; if omitted, show report for staff with branch_id IS NULL (Super Admin scope)
      const branchIdRaw = branch_id
      const branchIdStr = branchIdRaw ? String(branchIdRaw).trim() : ''
      if (branchIdStr && branchIdStr !== '' && branchIdStr !== 'undefined' && branchIdStr !== 'null' && branchIdStr !== '0') {
        effectiveBranchId = parseInt(branchIdStr, 10)
        if (!Number.isFinite(effectiveBranchId) || effectiveBranchId <= 0) {
          return res.status(400).json({ error: 'Valid branch_id is required when selecting a branch' })
        }
      }
      // else: effectiveBranchId stays null → we will filter by s.branch_id IS NULL below
    } else {
      // Branch user - always filter by their branch
      effectiveBranchId = userBranchId
    }

    const effectiveShopId = shop_id && shop_id !== '' ? parseInt(shop_id, 10) : null
    const effectiveCategoryId = category_id && category_id !== '' ? parseInt(category_id, 10) : null
    const finalResults = await buildMonthlyReportRows(user, {
      month,
      level,
      effectiveBranchId,
      isSuperAdmin,
      effectiveShopId,
      effectiveCategoryId,
      effectiveStartDate,
      effectiveEndDate
    })
    const formatReportDate = formatYmd

    const staffIds = [...new Set(finalResults.map((r) => r.id))]
    const auditorMap = new Map()
    const auditDayOpenMap = await loadAuditDayOpenMap(staffIds, month)
    const auditSessionMap = await loadAuditSessionMap(staffIds, month)

    if (staffIds.length > 0) {
      const placeholders = staffIds.map(() => '?').join(',')
      const [auditorRows] = await db.execute(
        `SELECT 
          a.staff_id,
          COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))) as report_date,
          ${reportShopSql('a')} as shop_id,
          u.username as auditor_name,
          u.id as auditor_id,
          MAX(a.last_audited_at) as last_audited_at,
          MIN(a.last_audited_at) as first_audited_at,
          COUNT(DISTINCT a.task_id) as task_count
         FROM audits a
         LEFT JOIN users u ON a.audited_by_user_id = u.id
         WHERE a.staff_id IN (${placeholders})
           AND DATE_FORMAT(COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))), '%Y-%m') = ?
           AND a.audited_by_user_id IS NOT NULL
           AND (
             a.status = 'completed'
             OR a.last_audited_at IS NOT NULL
           )
           ${realShopSkipPlaceholderSql('a')}
         GROUP BY a.staff_id, report_date, ${reportShopSql('a')}, u.id, u.username
         ORDER BY task_count DESC, last_audited_at DESC`,
        [...staffIds, month]
      )

      for (const aud of auditorRows) {
        const dateStr = formatReportDate(aud.report_date)
        const key = reportRowKey(aud.staff_id, dateStr, aud.shop_id)
        const info = {
          auditor_name: aud.auditor_name || 'N/A',
          auditor_id: aud.auditor_id,
          last_audited_at: aud.last_audited_at,
          first_audited_at: aud.first_audited_at
        }
        // Per auditor row (staff / day / shop / auditor)
        auditorMap.set(`${key}_u${aud.auditor_id}`, info)
        // Row without an auditor: the day's main auditor, as before
        if (!auditorMap.has(key)) auditorMap.set(key, info)
      }
    }

    // Per auditor row open / closed: closed when all of that auditor's audited tasks of the day
    // are locked by a closed session (audits.locked_session_id), open while any is not locked
    const rowLockMap = new Map()
    if (staffIds.length > 0) {
      const placeholders = staffIds.map(() => '?').join(',')
      const [lockRows] = await db.execute(
        `SELECT
           a.staff_id,
           COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))) as report_date,
           ${reportShopSql('a')} as shop_id,
           a.audited_by_user_id as auditor_id,
           SUM(a.locked_session_id IS NULL) as open_lines,
           MIN(a.locked_session_id) as first_locked_session_id,
           MAX(a.locked_session_id) as last_locked_session_id
         FROM audits a
         WHERE a.staff_id IN (${placeholders})
           AND DATE_FORMAT(COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))), '%Y-%m') = ?
           AND a.audited_by_user_id IS NOT NULL
           AND (a.status = 'completed' OR a.last_audited_at IS NOT NULL)
           ${realShopSkipPlaceholderSql('a')}
         GROUP BY a.staff_id, report_date, ${reportShopSql('a')}, a.audited_by_user_id`,
        [...staffIds, month]
      )
      const sessionIds = [...new Set(lockRows.map((r) => r.last_locked_session_id).filter((v) => v != null))]
      const sessionById = new Map()
      if (sessionIds.length) {
        const [sessRows] = await db.execute(
          `SELECT s.id, s.closed_at, s.closed_by_user_id, u.username AS closed_by_username
           FROM audit_sessions s LEFT JOIN users u ON u.id = s.closed_by_user_id
           WHERE s.id IN (${sessionIds.map(() => '?').join(',')})`,
          sessionIds
        )
        for (const s of sessRows) sessionById.set(Number(s.id), s)
      }
      for (const r of lockRows) {
        const key = `${reportRowKey(r.staff_id, formatReportDate(r.report_date), r.shop_id)}_u${r.auditor_id}`
        const open = Number(r.open_lines || 0) > 0
        rowLockMap.set(key, {
          open,
          firstLockedSessionId: r.first_locked_session_id != null ? Number(r.first_locked_session_id) : null,
          session: open ? null : sessionById.get(Number(r.last_locked_session_id)) || null
        })
      }
    }

    const shownRowKeys = await loadShownReportRowKeys()

    // Several auditors on one staff / day / shop: rows in the order each auditor started, and each
    // row shows the day's running total (earlier auditors' tasks + this auditor's tasks).
    const auditorInfoFor = (row) => {
      if (!row.report_date) return null
      const dayShopKey = reportRowKey(row.id, row.report_date, row.shop_id)
      return auditorMap.get(row.auditor_id != null ? `${dayShopKey}_u${row.auditor_id}` : dayShopKey) || null
    }
    const firstAt = (row) => {
      const t = auditorInfoFor(row)?.first_audited_at
      return t ? new Date(t).getTime() : 0
    }
    const runningTotals = new Map()
    const groups = new Map()
    for (const row of finalResults) {
      if (!row.report_date) continue
      const k = reportRowKey(row.id, row.report_date, row.shop_id)
      if (!groups.has(k)) groups.set(k, [])
      groups.get(k).push(row)
    }
    const orderInGroup = new Map()
    // Same start time (seconds): the auditor whose tasks were locked by an earlier session goes first
    const lockOrder = (row) => {
      if (!row.report_date || row.auditor_id == null) return Number.MAX_SAFE_INTEGER
      const lock = rowLockMap.get(`${reportRowKey(row.id, row.report_date, row.shop_id)}_u${row.auditor_id}`)
      return lock?.firstLockedSessionId ?? Number.MAX_SAFE_INTEGER
    }
    for (const list of groups.values()) {
      list.sort((a, b) => firstAt(a) - firstAt(b) || lockOrder(a) - lockOrder(b))
      let completedSoFar = 0
      let incompleteSoFar = 0
      list.forEach((row, i) => {
        completedSoFar += Number(row.completed_tasks || 0)
        incompleteSoFar += Number(row.incomplete_tasks || 0)
        runningTotals.set(row, { completed: completedSoFar, incomplete: incompleteSoFar })
        orderInGroup.set(row, i)
      })
    }
    finalResults.sort((a, b) => {
      const ad = a.report_date || ''
      const bd = b.report_date || ''
      if (ad !== bd) return bd.localeCompare(ad)
      const byName = String(a.staff_name || '').localeCompare(String(b.staff_name || ''))
      if (byName !== 0) return byName
      const byShop = String(a.shop_name || '').localeCompare(String(b.shop_name || ''))
      if (byShop !== 0) return byShop
      return (orderInGroup.get(a) ?? 0) - (orderInGroup.get(b) ?? 0)
    })

    // Month-to-date bonus / tasks follow the same order (oldest day first, then auditor order)
    const chronological = finalResults
      .filter((r) => r.report_date)
      .sort((a, b) => String(a.report_date).localeCompare(String(b.report_date)) ||
        String(a.shop_name || '').localeCompare(String(b.shop_name || '')) ||
        (orderInGroup.get(a) ?? 0) - (orderInGroup.get(b) ?? 0))
    const bonusSoFar = new Map()
    const tasksSoFar = new Map()
    for (const row of chronological) {
      const b = (bonusSoFar.get(row.id) || 0) + Number(row.bonus_increment || 0)
      const t = (tasksSoFar.get(row.id) || 0) + Number(row.new_tasks || 0)
      bonusSoFar.set(row.id, b)
      tasksSoFar.set(row.id, t)
      row.bonus_earned = b.toFixed(2)
      row.month_tasks = t
    }

    const reportData = finalResults.map((row) => {
      const totalTasks = Number(row.total_tasks || 0)
      const running = runningTotals.get(row)
      const rawCompleted = Number(running ? running.completed : row.completed_tasks || 0)
      const rawIncomplete = Number(running ? running.incomplete : row.incomplete_tasks || 0)
      const completedTasks = totalTasks > 0 ? Math.min(rawCompleted, totalTasks) : rawCompleted
      const incompleteTasks = totalTasks > 0 ? Math.min(rawIncomplete, totalTasks) : rawIncomplete
      const auditedTasks = running ? completedTasks + incompleteTasks : Number(row.audited_tasks || completedTasks + incompleteTasks)
      const completionPercent = totalTasks > 0 ? completedTasks / totalTasks : 0
      const reportDate = row.report_date
      const dayShopKey = reportDate ? reportRowKey(row.id, reportDate, row.shop_id) : null
      const auditorKey = dayShopKey
        ? row.auditor_id != null ? `${dayShopKey}_u${row.auditor_id}` : dayShopKey
        : null
      const auditorInfo = auditorKey
        ? auditorMap.get(auditorKey) || { auditor_name: 'N/A', auditor_id: null, last_audited_at: null }
        : { auditor_name: 'N/A', auditor_id: null, last_audited_at: null }

      const shareActive = monthOverlapsReportWindow(month, row.report_start_date, row.report_end_date)
      const auditDayKey = reportDate ? `${row.id}_${reportDate}` : null
      const rowLock =
        reportDate && row.auditor_id != null
          ? rowLockMap.get(`${reportRowKey(row.id, reportDate, row.shop_id)}_u${row.auditor_id}`)
          : null
      // Auditor row: its own tasks decide open / closed; otherwise the day's session, as before
      const auditDayOpen = rowLock
        ? rowLock.open
        : auditDayKey ? auditDayOpenMap.get(auditDayKey) !== false : true
      const daySession = auditDayKey ? auditSessionMap.get(auditDayKey) : null
      const sessionInfo = rowLock
        ? {
            ...(daySession || {}),
            status: rowLock.open ? 'OPEN' : 'CLOSED',
            closed_at: rowLock.session?.closed_at || null,
            closed_by_username: rowLock.session?.closed_by_username || null,
            closed_by_user_id: rowLock.session?.closed_by_user_id || null
          }
        : daySession
      const pendingTasks = Math.max(0, totalTasks - completedTasks)

      return {
        // Unique per auditor row; "Show" (row visibility) stays per staff / day / shop
        row_id: `${reportRowKey(row.id, reportDate, row.shop_id)}${row.auditor_id != null ? `_u${row.auditor_id}` : ''}`,
        staff_id: row.id,
        staff_name: row.staff_name,
        designation: row.designation || null,
        shop_id: row.shop_id != null ? Number(row.shop_id) : null,
        shop_name: row.shop_name || null,
        report_date: reportDate,
        audit_date: reportDate,
        current_level: Number(row.current_level || 1),
        branch_id: row.branch_id || null,
        branch_name: row.branch_name || 'N/A',
        total_tasks: totalTasks,
        audited_tasks: auditedTasks,
        completed_tasks: completedTasks,
        incomplete_tasks: incompleteTasks,
        pending_tasks: pendingTasks,
        audit_day_open: auditDayOpen,
        audit_session_status: sessionInfo?.status || (auditDayOpen ? 'OPEN' : 'CLOSED'),
        closed_at: sessionInfo?.closed_at || null,
        closed_by: sessionInfo?.closed_by_username || null,
        closed_by_user_id: sessionInfo?.closed_by_user_id || null,
        copied_from_audit_date: sessionInfo?.copied_from_audit_date || null,
        reward_amount: Number(row.reward_amount || 0),
        completion_percent: Number((completionPercent * 100).toFixed(2)),
        bonus_earned: Number(row.bonus_earned || 0),
        bonus_increment: Number(row.bonus_increment ?? row.bonus_earned ?? 0),
        new_tasks: Number(row.new_tasks || 0),
        repeat_tasks: Number(row.repeat_tasks || 0),
        other_level_tasks: Number(row.other_level_tasks || 0),
        month_tasks: Number(row.month_tasks || 0),
        // Shared with "Share" (this row only): shown in the Staff Auditing Report and to the staff member
        shown_in_staff_report: isReportRowShown(shownRowKeys, row.id, reportDate, row.shop_id, row.auditor_id),
        // The auditor this row belongs to (null = row without an auditor); used to share one row
        row_auditor_id: row.auditor_id != null ? Number(row.auditor_id) : null,
        is_paid: Number(row.is_paid || 0) === 1,
        days_until_promotion: row.days_until_promotion !== null ? Number(row.days_until_promotion) : null,
        auditor_name: auditorInfo.auditor_name,
        auditor_id: auditorInfo.auditor_id,
        last_audited_at: auditorInfo.last_audited_at,
        report_share_active_for_month: shareActive,
        report_start_date: row.report_start_date != null ? formatYmd(row.report_start_date) : null,
        report_end_date: row.report_end_date != null ? formatYmd(row.report_end_date) : null
      }
    })

    // Staff login: only the rows shared with them
    const viewerCtx = await getViewerStaffBranchContext(user)
    if (viewerCtx != null) {
      return res.json(reportData.filter((r) => r.shown_in_staff_report))
    }

    res.json(reportData)
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to generate monthly report' })
  }
})

// Staff monthly report:
// - Query params: staff_id (required), month=YYYY-MM (required)
// - Returns per-category completion and overall completion + earned bonus (pro-rated by completion)
router.get('/staff', requirePermission('reports.view'), async (req, res) => {
  try {
    const staffId = parseInt(req.query.staff_id, 10)
    const month = String(req.query.month || '').trim()
    if (!Number.isFinite(staffId) || !month || !/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ error: 'staff_id and month (YYYY-MM) are required' })
    }

    try {
      await enforceStaffReportScope(req, staffId, month)
    } catch (e) {
      if (e.statusCode === 403) return res.status(403).json({ error: e.message })
      throw e
    }

    // Get staff and current level
    const [staffRows] = await db.execute('SELECT id, current_level, job_role_id FROM staff WHERE id = ?', [staffId])
    if (staffRows.length === 0) {
      return res.status(404).json({ error: 'Staff member not found' })
    }
    const currentLevel = staffRows[0].current_level || 1
    const jobRoleId = staffRows[0].job_role_id ?? null

    // Audit points for the staff member's job role level
    const [levelRows] = await db.execute('SELECT audit_points FROM job_role_levels WHERE job_role_id = ? AND level_number = ?', [jobRoleId, currentLevel])
    const rewardAmount = levelRows.length ? Number(levelRows[0].audit_points || 0) : 0

    // Per-category completion for the given month
    // Only count audits where task level matches staff's current level
    const [categoryStats] = await db.execute(
      `
      SELECT 
        c.id as category_id,
        c.name as category_name,
        COUNT(CASE WHEN ${findInSetLevel('CAST(? AS CHAR)', 't.level')} > 0 AND (t.job_role_id IS NULL OR t.job_role_id <=> ?) THEN a.id ELSE NULL END) AS total_tasks,
        SUM(CASE WHEN ${findInSetLevel('CAST(? AS CHAR)', 't.level')} > 0 AND (t.job_role_id IS NULL OR t.job_role_id <=> ?) AND a.status = 'completed' THEN 1 ELSE 0 END) AS completed_tasks
      FROM categories c
      LEFT JOIN audits a 
        ON a.category_id = c.id
       AND a.staff_id = ?
       AND DATE_FORMAT(COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))), '%Y-%m') = ?
      LEFT JOIN tasks t ON a.task_id = t.id
      GROUP BY c.id, c.name
      ORDER BY c.name ASC
      `,
      [currentLevel, jobRoleId, currentLevel, jobRoleId, staffId, month]
    )

    // Overall completion
    const totals = categoryStats.reduce(
      (acc, row) => {
        acc.total += Number(row.total_tasks || 0)
        acc.completed += Number(row.completed_tasks || 0)
        return acc
      },
      { total: 0, completed: 0 }
    )
    const overallPct = totals.total > 0 ? (totals.completed / totals.total) : 0
    const earnedBonus = Number((rewardAmount * overallPct).toFixed(2))

    res.json({
      staff_id: staffId,
      month,
      level: currentLevel,
      reward_amount: rewardAmount,
      overall: {
        total_tasks: totals.total,
        completed_tasks: totals.completed,
        completion_percent: Number((overallPct * 100).toFixed(2)),
        earned_bonus: earnedBonus
      },
      categories: categoryStats.map(row => {
        const pct = row.total_tasks > 0 ? (row.completed_tasks / row.total_tasks) * 100 : 0
        return {
          category_id: row.category_id,
          category_name: row.category_name,
          total_tasks: Number(row.total_tasks || 0),
          completed_tasks: Number(row.completed_tasks || 0),
          completion_percent: Number(pct.toFixed(2))
        }
      })
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to generate staff report' })
  }
})

// Get unique audit dates for a staff member in a given month
router.get('/audit-dates', requirePermission('reports.view'), async (req, res) => {
  try {
    const staffId = parseInt(req.query.staff_id, 10)
    const month = String(req.query.month || '').trim()

    if (!Number.isFinite(staffId) || staffId <= 0) {
      return res.status(400).json({ error: 'staff_id is required' })
    }
    if (!/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ error: 'month (YYYY-MM) is required' })
    }

    try {
      await enforceStaffReportScope(req, staffId, month)
    } catch (e) {
      if (e.statusCode === 403) return res.status(403).json({ error: e.message })
      throw e
    }

    const user = getUserFromRequest(req)
    const auditDatesVis = viewerTaskVisibilityClause('t', user)

    // Get staff's current level
    const [staffRows] = await db.execute('SELECT current_level, job_role_id FROM staff WHERE id = ?', [staffId])
    const currentLevel = staffRows[0]?.current_level || 1
    const jobRoleId = staffRows[0]?.job_role_id ?? null
    const shopId = req.query.shop_id ? parseInt(req.query.shop_id) : null

    // Audit points for the staff member's job role level
    const [levelRows] = await db.execute('SELECT audit_points FROM job_role_levels WHERE job_role_id = ? AND level_number = ?', [jobRoleId, currentLevel])
    const rewardAmount = levelRows.length ? Number(levelRows[0].audit_points || 0) : 0

    // Get total tasks for this month/shop/level to use for bonus weight
    let totalTasksQuery = `
      SELECT COUNT(DISTINCT t.id) as total_tasks
      FROM tasks t
      JOIN categories c ON t.category_id = c.id
      LEFT JOIN category_shops cs ON c.id = cs.category_id
      LEFT JOIN staff_shops ss ON ss.staff_id = ?
      WHERE ${findInSetLevel('CAST(? AS CHAR)', 't.level')} > 0
        AND (t.job_role_id IS NULL OR t.job_role_id <=> ?)
        AND (c.id = ss.shop_id OR cs.shop_id = ss.shop_id OR c.rate_all_employees = 1)
        ${auditDatesVis.sql}
    `
    const totalTasksParams = [staffId, currentLevel, jobRoleId, ...auditDatesVis.params]
    if (shopId) {
      totalTasksQuery += ' AND (ss.shop_id = ?)'
      totalTasksParams.push(shopId)
    }

    const [totalTasksRows] = await db.execute(totalTasksQuery, totalTasksParams)
    const totalMonthTasks = totalTasksRows[0]?.total_tasks || 0
    const effectiveShopId = shopId ? parseInt(shopId, 10) : null

    let query = `
      SELECT 
        COALESCE(a.audit_date, DATE_FORMAT(COALESCE(a.completed_at, a.created_at), '%Y-%m-%d')) as audit_date,
        COUNT(DISTINCT CASE WHEN a.status = 'completed' AND (? IS NULL OR ${reportShopSql('a')} = ?) THEN t.id END) as completed_tasks,
        COUNT(DISTINCT CASE
          WHEN COALESCE(a.status, 'pending') != 'completed'
            AND (a.last_audited_at IS NOT NULL OR a.audited_by_user_id IS NOT NULL)
            AND (? IS NULL OR ${reportShopSql('a')} = ?)
          THEN t.id
        END) as incomplete_tasks,
        ${totalMonthTasks} as total_tasks_on_date
      FROM audits a
      JOIN tasks t ON a.task_id = t.id
      WHERE a.staff_id = ? 
        AND DATE_FORMAT(COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))), '%Y-%m') = ?
        AND ${findInSetLevel('CAST(? AS CHAR)', 't.level')} > 0
        AND (t.job_role_id IS NULL OR t.job_role_id <=> ?)
        AND (
          a.status = 'completed'
          OR a.last_audited_at IS NOT NULL
          OR a.audited_by_user_id IS NOT NULL
        )
        ${realShopSkipPlaceholderSql('a')}
        ${auditDatesVis.sql}
    `
    const params = [
      effectiveShopId,
      effectiveShopId,
      effectiveShopId,
      effectiveShopId,
      staffId,
      month,
      currentLevel,
      jobRoleId,
      ...auditDatesVis.params
    ]

    if (effectiveShopId) {
      query += ` AND ${reportShopSql('a')} = ?`
      params.push(effectiveShopId)
    }

    query += ' GROUP BY audit_date ORDER BY audit_date DESC'

    const [dates] = await db.execute(query, params)
    const sessionMap = await loadAuditSessionMap([staffId], month)

    // Bonus per date comes from the Monthly Reports rows (monthly logic: a task earns once per month)
    const [staffBranchRows] = await db.execute('SELECT branch_id FROM staff WHERE id = ?', [staffId])
    const staffBranchId = staffBranchRows[0]?.branch_id ?? null
    const monthlyRows = await buildMonthlyReportRows(user, {
      month,
      level: undefined,
      effectiveBranchId: staffBranchId,
      isSuperAdmin: staffBranchId == null,
      effectiveShopId,
      effectiveCategoryId: null,
      effectiveStartDate: null,
      effectiveEndDate: null
    })
    const bonusByDate = new Map()
    for (const r of monthlyRows) {
      if (Number(r.id) !== staffId || !r.report_date) continue
      bonusByDate.set(r.report_date, (bonusByDate.get(r.report_date) || 0) + Number(r.bonus_increment ?? r.bonus_earned ?? 0))
    }

    const formatReportDate = (d) => {
      if (d == null) return null
      if (d instanceof Date) {
        const year = d.getFullYear()
        const monthNum = String(d.getMonth() + 1).padStart(2, '0')
        const day = String(d.getDate()).padStart(2, '0')
        return `${year}-${monthNum}-${day}`
      }
      const s = String(d)
      return s.length >= 10 ? s.slice(0, 10) : s
    }

    const results = dates.map(d => {
      const completed = Number(d.completed_tasks || 0)
      const incomplete = Number(d.incomplete_tasks || 0)
      const audited = completed + incomplete
      const total = Number(d.total_tasks_on_date || 0)
      const dateStr = formatReportDate(d.audit_date)
      const bonus = (dateStr && bonusByDate.get(dateStr)) || 0
      const sessionKey = dateStr ? `${staffId}_${dateStr}` : null
      const sessionInfo = sessionKey ? sessionMap.get(sessionKey) : null
      const isOpen = sessionInfo ? sessionInfo.is_open : true

      return {
        date: d.audit_date,
        audit_date: dateStr,
        completed_tasks: completed,
        incomplete_tasks: incomplete,
        pending_tasks: Math.max(0, total - completed),
        audited_tasks: audited,
        total_tasks: total,
        bonus: Number(bonus.toFixed(2)),
        audit_session_status: sessionInfo?.status || (isOpen ? 'OPEN' : 'CLOSED'),
        audit_day_open: isOpen,
        closed_at: sessionInfo?.closed_at || null,
        closed_by: sessionInfo?.closed_by_username || null,
        copied_from_audit_date: sessionInfo?.copied_from_audit_date || null,
        completion_percent: total > 0 ? Number(((completed / total) * 100).toFixed(2)) : 0
      }
    })

    res.json(results)
  } catch (error) {
    console.error('Error fetching audit dates:', error)
    res.status(500).json({ error: 'Failed to fetch audit dates' })
  }
})

// Get detailed tasks for a staff member in a given month
// Returns individual tasks with audit status and reference photo (completed and incomplete)
router.get('/staff-tasks', requirePermission('reports.view'), async (req, res) => {
  try {
    const staffId = parseInt(req.query.staff_id, 10)
    const month = String(req.query.month || '').trim()
    const shopId = req.query.shop_id ? parseInt(req.query.shop_id, 10) : null

    if (!Number.isFinite(staffId) || !month || !/^\d{4}-\d{2}$/.test(month)) {
      return res.status(400).json({ error: 'staff_id and month (YYYY-MM) are required' })
    }

    try {
      await enforceStaffReportScope(req, staffId, month)
    } catch (e) {
      if (e.statusCode === 403) return res.status(403).json({ error: e.message })
      throw e
    }

    const user = getUserFromRequest(req)
    const visT = viewerTaskVisibilityClause('t', user)

    const dateStr = req.query.date != null ? String(req.query.date).trim() : ''
    const hasDate = /^\d{4}-\d{2}-\d{2}$/.test(dateStr)

    let latestAuditSubfilter = `
        WHERE staff_id = ?
          AND DATE_FORMAT(COALESCE(audit_date, DATE(COALESCE(completed_at, created_at))), '%Y-%m') = ?
    `
    const latestSubParams = [staffId, month]
    latestAuditSubfilter += realShopSkipPlaceholderSql('audits')
    if (hasDate) {
      latestAuditSubfilter += `
          AND DATE_FORMAT(COALESCE(audit_date, DATE(COALESCE(completed_at, created_at))), '%Y-%m-%d') = ?
      `
      latestSubParams.push(dateStr)
    }
    if (shopId && Number.isFinite(shopId)) {
      // Only the visit at this shop. A completion stamped on another shop must not
      // change this shop's score or auditor.
      latestAuditSubfilter += `
          AND ${reportShopSql('audits')} = ?
      `
      latestSubParams.push(shopId)
    }

    let shopFilterSql = ''
    const shopParams = []
    if (shopId && Number.isFinite(shopId)) {
      const taskPool = shopTaskPoolClause('t', 'c', 's_staff.id', shopId)
      shopFilterSql = `
        AND (EXISTS (SELECT 1 FROM staff_shops ss WHERE ss.staff_id = s_staff.id AND ss.shop_id = ?))
        ${taskPool.sql}
      `
      shopParams.push(shopId, ...taskPool.params)
    }

    const query = `
      SELECT
        a.id AS audit_id,
        COALESCE(a.status, 'pending') AS audit_status,
        CASE
          WHEN a.id IS NULL THEN 'not_audited'
          WHEN COALESCE(a.status, 'pending') = 'completed' THEN 'completed'
          WHEN a.last_audited_at IS NOT NULL OR a.audited_by_user_id IS NOT NULL THEN 'incomplete'
          ELSE 'not_audited'
        END AS audit_state,
        a.completed_at,
        a.last_audited_at,
        a.audit_photo,
        t.id AS task_id,
        t.task_details,
        t.points,
        t.level AS task_level,
        t.reference_photo,
        c.name AS category_name,
        c.id AS category_id,
        sub.name AS subcategory_name,
        u.username AS audited_by_username
      FROM tasks t
      INNER JOIN staff s_staff ON s_staff.id = ?
      LEFT JOIN categories c ON t.category_id = c.id
      LEFT JOIN subcategories sub ON t.subcategory_id = sub.id
      LEFT JOIN (
        SELECT task_id,
          CAST(SUBSTRING_INDEX(
            GROUP_CONCAT(id ORDER BY COALESCE(last_audited_at, completed_at, created_at) DESC, id DESC),
            ',', 1
          ) AS UNSIGNED) AS latest_id
        FROM audits
        ${latestAuditSubfilter}
        GROUP BY task_id
      ) latest_audits ON latest_audits.task_id = t.id
      LEFT JOIN audits a ON a.id = latest_audits.latest_id
      LEFT JOIN users u ON a.audited_by_user_id = u.id
      WHERE ${findInSetLevel('CAST(s_staff.current_level AS CHAR)', 't.level')} > 0 AND (t.job_role_id IS NULL OR t.job_role_id = s_staff.job_role_id)
      ${visT.sql}
      ${shopFilterSql}
      ORDER BY
        CASE
          WHEN COALESCE(a.status, 'pending') = 'completed' THEN 0
          WHEN a.last_audited_at IS NOT NULL OR a.audited_by_user_id IS NOT NULL THEN 1
          WHEN a.id IS NULL THEN 2
          ELSE 3
        END,
        c.name,
        sub.name,
        t.id
    `

    const params = [staffId, ...latestSubParams, ...visT.params, ...shopParams]

    const [tasks] = await db.execute(query, params)
    res.json(tasks)
  } catch (error) {
    console.error('Error fetching staff tasks:', error)
    res.status(500).json({ error: 'Failed to fetch staff tasks' })
  }
})

// Staff performance report (for Staff Auditing Report sidebar tab)
// Staff Auditing Report rows (one per staff). Optional staff_id limits the result to one staff.
async function computeStaffPerformance(user, query) {
    const { shop_id, category_id, start_date, end_date } = query
    const onlyStaffId = Number.parseInt(query.staff_id, 10) > 0 ? Number.parseInt(query.staff_id, 10) : null

    const userBranchId = getBranchId(user)
    const isSuperAdmin = userBranchId == null || Number(userBranchId) === 0

    // Determine target branch
    let effectiveBranchId = null
    if (isSuperAdmin) {
      effectiveBranchId = null
    } else {
      effectiveBranchId = userBranchId
    }

    // Resolve whether the logged-in user is a staff member (linked via staff.user_id).
    // Staff users only see their own report regardless of branch.
    let viewerStaffId = null
    if (user && user.id != null) {
      try {
        const [staffLinkRows] = await db.execute(
          'SELECT id FROM staff WHERE user_id = ? LIMIT 1',
          [user.id]
        )
        if (staffLinkRows.length > 0) {
          const sid = Number(staffLinkRows[0].id)
          if (Number.isFinite(sid) && sid > 0) viewerStaffId = sid
        }
      } catch (_) {
        // staff.user_id column may not exist on older deployments — leave viewerStaffId null
      }
    }

    // Only audits of a Monthly Reports row that is shared ("Share" per row: staff / date / shop /
    // auditor; auditor_id 0 = older entry covering the whole staff / date / shop)
    const shownRowSql = `
        AND EXISTS (
          SELECT 1 FROM report_row_visibility rv
          WHERE rv.staff_id = a.staff_id
            AND rv.report_date = COALESCE(a.audit_date, DATE(a.completed_at), DATE(a.created_at))
            AND rv.shop_id = COALESCE(${reportShopSql('a')}, 0)
            AND (rv.auditor_id = COALESCE(a.audited_by_user_id, 0) OR rv.auditor_id = 0)
            AND rv.shown = 1
        )`

    // Use a derived table to calculate daily compliance and prorated bonuses
    let innerQuery = `
      SELECT 
        s.id as staff_id,
        s.name as staff_name,
        COALESCE(a.audit_date, DATE(a.completed_at), DATE(a.created_at)) as report_date,
        COUNT(DISTINCT a.task_id) as completed_tasks,
        SUM(t.points) as day_points,
        MAX(a.completed_at) as last_audit_at,
        (
          SELECT COUNT(DISTINCT t2.id) 
          FROM tasks t2 
          LEFT JOIN category_shops cs2 ON t2.category_id = cs2.category_id 
          LEFT JOIN categories cat2 ON t2.category_id = cat2.id
          WHERE ${findInSetLevel('CAST(s.current_level AS CHAR)', 't2.level')} > 0 AND (t2.job_role_id IS NULL OR t2.job_role_id = s.job_role_id) 
          AND (cs2.shop_id = a.shop_id OR cat2.rate_all_employees = 1)
        ) as daily_pool,
        COALESCE(lm.audit_points, 0) as reward_amount
      FROM staff s
      JOIN audits a ON s.id = a.staff_id
      JOIN tasks t ON a.task_id = t.id
      LEFT JOIN job_role_levels lm ON lm.job_role_id = s.job_role_id AND lm.level_number = s.current_level
      WHERE a.status = 'completed'
        ${shownRowSql}
    `
    const params = []
    const shownRowKeys = await loadShownReportRowKeys()
    let filterSql = ''

    if (shop_id && shop_id !== 'all') {
      filterSql += ` AND ${reportShopSql('a')} = ?`
      params.push(shop_id)
    }

    if (category_id) {
      filterSql += ' AND a.category_id = ?'
      params.push(category_id)
    }

    if (start_date && end_date) {
      filterSql += ' AND COALESCE(a.audit_date, DATE(a.completed_at), DATE(a.created_at)) BETWEEN ? AND ?'
      params.push(start_date, end_date)
    }

    if (onlyStaffId != null) {
      filterSql += ' AND s.id = ?'
      params.push(onlyStaffId)
    }

    if (viewerStaffId != null) {
      // Staff user: hard-restrict to their own report.
      filterSql += ' AND s.id = ?'
      params.push(viewerStaffId)
    } else if (effectiveBranchId != null) {
      // Branch isolation
      filterSql += ' AND s.branch_id = ?'
      params.push(effectiveBranchId)
    } else if (isSuperAdmin) {
      filterSql += ' AND s.branch_id IS NULL'
    }

    innerQuery += filterSql + `
      GROUP BY s.id, s.name, report_date, a.shop_id
    `

    // Points = sum of points of the distinct tasks counted in the shown rows' "Tasks Completed"
    // (staff's level tasks, one per task per row), so they match the Monthly Reports page.
    const [pointRows] = await db.execute(
      `SELECT staff_id, SUM(points) AS total_points
       FROM (
         SELECT DISTINCT
           s.id AS staff_id,
           COALESCE(a.audit_date, DATE(a.completed_at), DATE(a.created_at)) AS report_date,
           COALESCE(${reportShopSql('a')}, 0) AS report_shop,
           a.task_id,
           t.points
         FROM staff s
         JOIN audits a ON s.id = a.staff_id
         JOIN tasks t ON a.task_id = t.id
         WHERE a.status = 'completed'
           AND ${findInSetLevel('CAST(s.current_level AS CHAR)', 't.level')} > 0 AND (t.job_role_id IS NULL OR t.job_role_id = s.job_role_id)
           ${shownRowSql}
           ${filterSql}
       ) AS shown_tasks
       GROUP BY staff_id`,
      params
    )
    const pointsByStaff = new Map(pointRows.map((r) => [Number(r.staff_id), Number(r.total_points || 0)]))

    // Counts, points and last audit per staff. earned_bonus from this query is only a placeholder:
    // it is replaced below with the Monthly Reports page bonus so both pages agree.
    const finalQuery = `
      SELECT
        staff_id,
        staff_name,
        SUM(completed_audits) as completed_audits,
        SUM(total_points) as total_points,
        SUM(month_bonus) as earned_bonus,
        MAX(last_audit_at) as last_audit_at
      FROM (
        SELECT
          staff_id,
          staff_name,
          DATE_FORMAT(report_date, '%Y-%m') as report_month,
          SUM(completed_tasks) as completed_audits,
          SUM(day_points) as total_points,
          CASE WHEN SUM(daily_pool) > 0
            THEN MAX(reward_amount) * SUM(LEAST(completed_tasks, daily_pool)) / SUM(daily_pool)
            ELSE 0 END as month_bonus,
          MAX(last_audit_at) as last_audit_at
        FROM (${innerQuery}) as daily_stats
        GROUP BY staff_id, staff_name, report_month
      ) as monthly_stats
      GROUP BY staff_id, staff_name
      ORDER BY earned_bonus DESC, completed_audits DESC, total_points DESC
    `

    const [results] = await db.execute(finalQuery, params)

    // Bonus must match the Monthly Reports page: sum that page's per-row bonus_earned
    // (level reward × completed / day pool) for every month in the selected range.
    const effectiveShopId = shop_id && shop_id !== 'all' ? parseInt(shop_id, 10) : null
    const effectiveCategoryId = category_id ? parseInt(category_id, 10) : null
    const hasRange = /^\d{4}-\d{2}-\d{2}$/.test(String(start_date || '')) && /^\d{4}-\d{2}-\d{2}$/.test(String(end_date || ''))

    let months = []
    if (hasRange) {
      let [y, m] = String(start_date).slice(0, 7).split('-').map(Number)
      const endMonth = String(end_date).slice(0, 7)
      for (let ym = String(start_date).slice(0, 7); ym <= endMonth; ym = `${y}-${String(m).padStart(2, '0')}`) {
        months.push(ym)
        m += 1
        if (m > 12) { m = 1; y += 1 }
      }
    } else {
      const monthSql = `
        SELECT DISTINCT DATE_FORMAT(COALESCE(audit_date, DATE(COALESCE(completed_at, created_at))), '%Y-%m') AS ym
        FROM audits
        ${effectiveShopId ? `WHERE ${reportShopSql('audits')} = ?` : ''}
      `
      const [monthRows] = await db.execute(monthSql, effectiveShopId ? [effectiveShopId] : [])
      months = monthRows.map(r => r.ym).filter(Boolean)
    }

    const bonusByStaff = new Map()
    // Completed audits = sum of "Tasks Completed" of the shown Monthly Reports rows (same numbers as that page)
    const auditsByStaff = new Map()
    for (const month of months) {
      const [y, mo] = month.split('-').map(Number)
      const monthStart = `${month}-01`
      const monthEnd = `${month}-${String(new Date(y, mo, 0).getDate()).padStart(2, '0')}`
      const rows = await buildMonthlyReportRows(user, {
        month,
        level: undefined,
        effectiveBranchId,
        isSuperAdmin,
        effectiveShopId,
        effectiveCategoryId,
        effectiveStartDate: hasRange ? (start_date > monthStart ? start_date : monthStart) : null,
        effectiveEndDate: hasRange ? (end_date < monthEnd ? end_date : monthEnd) : null
      })
      for (const row of rows) {
        // Only rows shared on the Monthly Reports page ("Share" per row)
        if (!isReportRowShown(shownRowKeys, row.id, row.report_date, row.shop_id, row.auditor_id)) continue
        const key = Number(row.id)
        if (onlyStaffId != null && key !== onlyStaffId) continue
        bonusByStaff.set(key, (bonusByStaff.get(key) || 0) + Number(row.bonus_increment ?? row.bonus_earned ?? 0))
        auditsByStaff.set(key, (auditsByStaff.get(key) || 0) + Number(row.completed_tasks || 0))
      }
    }

    const formatted = results
      .map(r => ({
        ...r,
        completed_audits: auditsByStaff.get(Number(r.staff_id)) || 0,
        total_points: pointsByStaff.get(Number(r.staff_id)) || 0,
        earned_bonus: Number((bonusByStaff.get(Number(r.staff_id)) || 0).toFixed(2))
      }))
      .sort((a, b) =>
        b.earned_bonus - a.earned_bonus ||
        Number(b.completed_audits) - Number(a.completed_audits) ||
        Number(b.total_points) - Number(a.total_points)
      )

    return formatted
}

router.get('/staff-performance', requirePermission('reports.view'), async (req, res) => {
  try {
    res.json(await computeStaffPerformance(getUserFromRequest(req), req.query))
  } catch (error) {
    console.error('Error fetching staff performance:', error)
    res.status(500).json({ error: 'Failed to fetch staff performance' })
  }
})

// Staff Auditing Report "Details": one staff's audits, points and bonus per month of a year.
// Query: staff_id (required), year=YYYY (default current year), shop_id, category_id
router.get('/staff-performance/yearly', requirePermission('reports.view'), async (req, res) => {
  try {
    const staffId = Number.parseInt(req.query.staff_id, 10)
    if (!(staffId > 0)) return res.status(400).json({ error: 'staff_id is required' })
    const year = /^\d{4}$/.test(String(req.query.year || '')) ? String(req.query.year) : String(new Date().getFullYear())
    const user = getUserFromRequest(req)
    const months = []
    for (let m = 1; m <= 12; m++) {
      const month = `${year}-${String(m).padStart(2, '0')}`
      const lastDay = String(new Date(Number(year), m, 0).getDate()).padStart(2, '0')
      const [row] = await computeStaffPerformance(user, {
        shop_id: req.query.shop_id,
        category_id: req.query.category_id,
        start_date: `${month}-01`,
        end_date: `${month}-${lastDay}`,
        staff_id: staffId
      })
      months.push({
        month,
        completed_audits: Number(row?.completed_audits || 0),
        total_points: Number(row?.total_points || 0),
        earned_bonus: Number(row?.earned_bonus || 0)
      })
    }
    const totals = months.reduce(
      (t, m) => ({
        completed_audits: t.completed_audits + m.completed_audits,
        total_points: t.total_points + m.total_points,
        earned_bonus: Number((t.earned_bonus + m.earned_bonus).toFixed(2))
      }),
      { completed_audits: 0, total_points: 0, earned_bonus: 0 }
    )
    res.json({ staff_id: staffId, year, months, totals })
  } catch (error) {
    console.error('Error fetching yearly staff performance:', error)
    res.status(500).json({ error: 'Failed to fetch yearly staff performance' })
  }
})

// Manager Reports: which **user** (auditor) completed staff audits — not staff performance
// Query: month=YYYY-MM (optional), shop_id, category_id
//
// Visibility rules:
//   - Staff user (linked via `staff.user_id` / `users.staff_id`, or Staff role): only audits
//     performed by themselves (a.audited_by_user_id = their user id).
//   - Branch user (branchId set, not linked to a staff row): only audits of staff in
//     their own branch (s.branch_id = userBranchId).
//   - Super Admin (no branchId): audits of staff with branch_id IS NULL (existing scope).
router.get('/manager-audits', requirePermission('reports.view'), async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    const { month, shop_id, category_id, start_date, end_date } = req.query

    const userBranchId = getBranchId(user)
    const isSuperAdmin = userBranchId == null || Number(userBranchId) === 0
    let effectiveBranchId = null
    if (!isSuperAdmin) {
      effectiveBranchId = userBranchId
    }

    // Resolve whether the logged-in user is a staff member (linked via staff.user_id).
    // Staff users only see audits performed on themselves regardless of branch.
    let viewerStaffId = null
    if (user && user.id != null) {
      try {
        const [staffLinkRows] = await db.execute(
          'SELECT id FROM staff WHERE user_id = ? LIMIT 1',
          [user.id]
        )
        if (staffLinkRows.length > 0) {
          const sid = Number(staffLinkRows[0].id)
          if (Number.isFinite(sid) && sid > 0) viewerStaffId = sid
        }
      } catch (_) {
        // staff.user_id column may not exist on older deployments — leave viewerStaffId null
      }
      // Fallback: some logins are linked only via users.staff_id
      if (viewerStaffId == null) {
        try {
          const [userLinkRows] = await db.execute(
            'SELECT staff_id FROM users WHERE id = ? LIMIT 1',
            [user.id]
          )
          const sid = Number(userLinkRows[0]?.staff_id)
          if (Number.isFinite(sid) && sid > 0) viewerStaffId = sid
        } catch (_) {
          // users.staff_id column may not exist — leave viewerStaffId null
        }
      }
    }

    // Staff login (linked staff row or Staff role): never fall back to branch-wide data
    const isStaffRole = String(user?.role || '').toLowerCase().includes('staff')
    const isStaffViewer = viewerStaffId != null || isStaffRole

    const conditions = [`a.status = 'completed'`, `a.audited_by_user_id IS NOT NULL`]
    const params = []

    const startD = start_date != null ? String(start_date).trim() : ''
    const endD = end_date != null ? String(end_date).trim() : ''
    const dateRe = /^\d{4}-\d{2}-\d{2}$/
    const hasRange = dateRe.test(startD) && dateRe.test(endD)

    if (hasRange) {
      if (startD > endD) {
        return res.status(400).json({ error: 'start_date must be on or before end_date' })
      }
      conditions.push(
        `COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))) BETWEEN ? AND ?`
      )
      params.push(startD, endD)
    } else if (startD || endD) {
      return res.status(400).json({ error: 'Both start_date and end_date (YYYY-MM-DD) are required for a date range' })
    } else if (month && /^\d{4}-\d{2}$/.test(String(month).trim())) {
      conditions.push(
        `DATE_FORMAT(COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))), '%Y-%m') = ?`
      )
      params.push(String(month).trim())
    }

    if (shop_id !== undefined && shop_id !== null && String(shop_id).trim() !== '') {
      const sid = parseInt(shop_id, 10)
      if (Number.isFinite(sid) && sid > 0) {
        conditions.push('a.shop_id = ?')
        params.push(sid)
      }
    }

    if (category_id !== undefined && category_id !== null && String(category_id).trim() !== '') {
      const cid = parseInt(category_id, 10)
      if (Number.isFinite(cid) && cid > 0) {
        conditions.push('t.category_id = ?')
        params.push(cid)
      }
    }

    if (isStaffViewer) {
      // Staff user: hard-restrict to audits performed by the logged-in user.
      conditions.push('a.audited_by_user_id = ?')
      params.push(user.id)
    } else if (effectiveBranchId != null && Number(effectiveBranchId) !== 0) {
      // Branch user: audits of staff in their branch.
      conditions.push('s.branch_id = ?')
      params.push(effectiveBranchId)
    } else if (isSuperAdmin) {
      conditions.push('s.branch_id IS NULL')
    }

    const where = conditions.join(' AND ')

    const baseFrom = `
      FROM audits a
      INNER JOIN users u ON a.audited_by_user_id = u.id
      INNER JOIN tasks t ON a.task_id = t.id
      INNER JOIN staff s ON a.staff_id = s.id
    `

    const [summaryRows] = await db.execute(
      `
      SELECT
        u.id AS auditor_user_id,
        u.username AS auditor_username,
        COUNT(a.id) AS audits_completed,
        COALESCE(SUM(t.points), 0) AS total_points,
        COUNT(DISTINCT DATE(COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))))) AS days_active,
        COUNT(DISTINCT a.shop_id) AS distinct_shops,
        MAX(COALESCE(a.last_audited_at, a.completed_at, a.created_at)) AS last_activity_at
      ${baseFrom}
      WHERE ${where}
      GROUP BY u.id, u.username
      ORDER BY audits_completed DESC, last_activity_at DESC
      `,
      params
    )

    const [activityRows] = await db.execute(
      `
      SELECT
        a.id AS audit_id,
        COALESCE(a.audit_date, DATE(COALESCE(a.completed_at, a.created_at))) AS audit_date,
        a.audited_by_user_id,
        u.username AS auditor_username,
        t.points AS task_points,
        t.task_details,
        c.name AS category_name,
        COALESCE(shp.name, shop_cat.name) AS shop_name
      ${baseFrom}
      LEFT JOIN categories c ON t.category_id = c.id
      LEFT JOIN categories shp ON a.shop_id = shp.id AND (shp.is_shop = 1 OR shp.is_shop = true)
      LEFT JOIN categories shop_cat ON shop_cat.id = a.category_id AND (shop_cat.is_shop = 1 OR shop_cat.is_shop = true)
      WHERE ${where}
      ORDER BY COALESCE(a.last_audited_at, a.completed_at, a.created_at) DESC
      LIMIT 300
      `,
      params
    )

    res.json({
      summary: (summaryRows || []).map((r) => ({
        ...r,
        audits_completed: Number(r.audits_completed || 0),
        total_points: Number(r.total_points || 0),
        days_active: Number(r.days_active || 0),
        distinct_shops: Number(r.distinct_shops || 0)
      })),
      activity: activityRows || []
    })
  } catch (error) {
    console.error('Error fetching manager audits:', error)
    res.status(500).json({ error: 'Failed to fetch manager audit report' })
  }
})

module.exports = router
module.exports.buildMonthlyReportRows = buildMonthlyReportRows

