/**
 * Multi-date audit period verification.
 * Run: node scripts/test-audit-session-flow.js
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') })

const db = require('../config/database')
const {
  ensureAuditSessionForDate,
  closeAuditSession,
  countTaskStatesForDate,
  getAuditDayOpen,
  getOpenAuditSession,
  formatAuditDate
} = require('../utils/auditDayStatus')

const STAFF_ID = Number(process.env.STAFF_ID || 0)
const D2 = process.env.TEST_DATE_2 || '2026-06-02'
const D3 = process.env.TEST_DATE_3 || '2026-06-03'
const D4 = process.env.TEST_DATE_4 || '2026-06-04'
const D5 = process.env.TEST_DATE_5 || '2026-06-05'
const D6 = process.env.TEST_DATE_6 || '2026-06-06'

function assert(cond, msg) {
  if (!cond) throw new Error(`ASSERT FAILED: ${msg}`)
  console.log(`  ✓ ${msg}`)
}

async function cleanup(staffId, dates) {
  for (const d of dates) {
    await db.execute('DELETE FROM audit_day_status WHERE staff_id = ? AND audit_date = ?', [
      staffId,
      d
    ])
    await db.execute(
      `DELETE FROM audits WHERE staff_id = ? AND DATE_FORMAT(COALESCE(audit_date, DATE(created_at)), '%Y-%m-%d') = ?`,
      [staffId, d]
    )
  }
  await db.execute(
    `DELETE s FROM audit_sessions s
     WHERE s.staff_id = ?
       AND NOT EXISTS (SELECT 1 FROM audit_day_status ads WHERE ads.audit_session_id = s.id)`,
    [staffId]
  )
}

async function getValidTaskRefs() {
  const [rows] = await db.execute(
    `SELECT t.id AS task_id, t.category_id, t.subcategory_id
     FROM tasks t WHERE t.subcategory_id IS NOT NULL ORDER BY t.id ASC LIMIT 20`
  )
  assert(rows.length >= 10, 'Need at least 10 tasks in DB for test')
  return rows
}

async function getValidUserId() {
  const [rows] = await db.execute('SELECT id FROM users ORDER BY id ASC LIMIT 1')
  return rows[0]?.id || null
}

async function seedCompletedTasks(staffId, auditDate, count, taskRefs, userId) {
  const day = formatAuditDate(auditDate)
  const createdAt = `${day} 00:00:00`
  for (const ref of taskRefs.slice(0, count)) {
    await db.execute(
      `DELETE FROM audits WHERE staff_id = ? AND task_id = ? AND DATE_FORMAT(COALESCE(audit_date, DATE(created_at)), '%Y-%m-%d') = ?`,
      [staffId, ref.task_id, day]
    )
    await db.execute(
      `INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points, created_at, audit_date, completed_at, last_audited_at, audited_by_user_id)
       VALUES (?, ?, ?, ?, 'completed', 1, ?, ?, ?, NOW(), ?)`,
      [staffId, ref.category_id, ref.subcategory_id, ref.task_id, createdAt, day, createdAt, userId]
    )
  }
}

async function main() {
  let staffId = STAFF_ID
  if (!staffId) {
    const [rows] = await db.execute('SELECT id FROM staff ORDER BY id ASC LIMIT 1')
    staffId = rows[0]?.id
  }
  assert(staffId, `Using staff_id=${staffId}`)

  const allDates = [D2, D3, D4, D5, D6]
  console.log('\n--- Cleanup ---')
  await cleanup(staffId, allDates)

  const taskRefs = await getValidTaskRefs()
  const userId = await getValidUserId()

  console.log('\n--- Period 1: Jun 2 (3 tasks), Jun 3, Jun 4 — same session ---')
  await seedCompletedTasks(staffId, D2, 3, taskRefs, userId)
  const p1d2 = await ensureAuditSessionForDate(staffId, D2, userId)
  const session1Id = p1d2.session.audit_session_id
  assert(session1Id, 'Period 1 session created')

  const p1d3 = await ensureAuditSessionForDate(staffId, D3, userId)
  assert(p1d3.init_type === 'added_to_period', `Jun 3 added to period (got ${p1d3.init_type})`)
  assert(p1d3.session.audit_session_id === session1Id, 'Jun 3 same session as Jun 2')

  await ensureAuditSessionForDate(staffId, D4, userId)
  const openBeforeClose = await getOpenAuditSession(staffId)
  assert(openBeforeClose && Number(openBeforeClose.id) === session1Id, 'One open session for all 3 dates')

  console.log('\n--- Close period from Jun 4 — locks Jun 2 partial day too ---')
  const closed1 = await closeAuditSession(staffId, D4, userId)
  assert(closed1.status === 'CLOSED', 'Period 1 closed')
  assert(closed1.closed_dates.includes(D2), 'Jun 2 in closed period')
  assert(closed1.closed_dates.includes(D3), 'Jun 3 in closed period')
  assert(closed1.closed_dates.includes(D4), 'Jun 4 in closed period')

  const jun2Open = await getAuditDayOpen(staffId, D2)
  assert(jun2Open === false, 'Jun 2 locked (only 3/10 audited but period closed)')

  console.log('\n--- Period 2: Jun 5 fresh, Jun 6 added, then close ---')
  const p2d5 = await ensureAuditSessionForDate(staffId, D5, userId)
  assert(p2d5.init_type === 'fresh', 'Jun 5 starts new period')
  const session2Id = p2d5.session.audit_session_id
  assert(session2Id !== session1Id, 'Period 2 is separate from period 1')

  await seedCompletedTasks(staffId, D5, 2, taskRefs, userId)
  const p2d6 = await ensureAuditSessionForDate(staffId, D6, userId)
  assert(p2d6.session.audit_session_id === session2Id, 'Jun 6 in period 2')

  const closed2 = await closeAuditSession(staffId, D6, userId)
  assert(closed2.status === 'CLOSED', 'Period 2 closed')
  assert(closed2.closed_dates.includes(D5), 'Jun 5 in period 2')
  assert(closed2.closed_dates.includes(D6), 'Jun 6 in period 2')

  const c2d5 = await countTaskStatesForDate(staffId, D5)
  assert(c2d5.completed_task_count === 2, `Jun 5 kept its 2 completed (got ${c2d5.completed_task_count})`)

  console.log('\n✅ Multi-date audit period checks passed.\n')
  await cleanup(staffId, allDates)
  process.exit(0)
}

main().catch((err) => {
  console.error('\n❌ Test failed:', err.message || err.code || err)
  if (err.stack) console.error(err.stack)
  process.exit(1)
})
