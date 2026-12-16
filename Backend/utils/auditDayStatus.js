const db = require('../config/database')

let tablesEnsured = false

async function ensureColumn(conn, table, column, definition) {
  const executor = conn || db
  try {
    const [rows] = await executor.execute(
      `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? AND COLUMN_NAME = ?`,
      [table, column]
    )
    if (Number(rows[0]?.cnt || 0) === 0) {
      await executor.execute(`ALTER TABLE ${table} ADD COLUMN ${column} ${definition}`)
      return true
    }
  } catch (err) {
    console.warn(`ensureColumn ${table}.${column}:`, err.message)
  }
  return false
}

/** SQL: audit line was acted on (completed, marked incomplete, or has an auditor). */
const TOUCHED_AUDIT_SQL = (alias) =>
  `(${alias}.status = 'completed' OR ${alias}.last_audited_at IS NOT NULL OR ${alias}.audited_by_user_id IS NOT NULL)`

/**
 * audits.locked_session_id: set when the session a task was audited in is closed.
 * Locked lines are read-only; untouched lines of the same day stay open for later sessions.
 */
async function ensureAuditLockColumn() {
  const added = await ensureColumn(null, 'audits', 'locked_session_id', 'INT NULL')
  if (!added) return
  // One-time backfill: lines already audited on days of closed sessions keep their lock
  await db.execute(
    `UPDATE audits a
     INNER JOIN audit_day_status ads
       ON ads.staff_id = a.staff_id AND ads.audit_date = DATE(COALESCE(a.audit_date, a.created_at))
     INNER JOIN audit_sessions s ON s.id = ads.audit_session_id AND s.status = 'CLOSED'
     SET a.locked_session_id = s.id
     WHERE a.locked_session_id IS NULL AND ${TOUCHED_AUDIT_SQL('a')}`
  )
}

async function ensureAuditSessionsTable(conn) {
  const executor = conn || db
  await executor.execute(`
    CREATE TABLE IF NOT EXISTS audit_sessions (
      id INT AUTO_INCREMENT PRIMARY KEY,
      staff_id INT NOT NULL,
      status ENUM('OPEN', 'CLOSED') NOT NULL DEFAULT 'OPEN',
      started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      closed_at DATETIME NULL,
      closed_by_user_id INT NULL,
      KEY idx_audit_sessions_staff_status (staff_id, status),
      KEY idx_audit_sessions_staff_started (staff_id, started_at)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `)
}

async function ensureAuditDayStatusTable() {
  if (tablesEnsured) return
  try {
    await ensureAuditSessionsTable()
    await db.execute(`
      CREATE TABLE IF NOT EXISTS audit_day_status (
        id INT AUTO_INCREMENT PRIMARY KEY,
        staff_id INT NOT NULL,
        audit_date DATE NOT NULL,
        audit_session_id INT NULL,
        is_open TINYINT(1) NOT NULL DEFAULT 1,
        updated_at DATETIME NULL,
        updated_by_user_id INT NULL,
        closed_at DATETIME NULL,
        closed_by_user_id INT NULL,
        copied_from_audit_date DATE NULL,
        completed_task_count INT NULL,
        total_task_count INT NULL,
        UNIQUE KEY uq_audit_day_staff (staff_id, audit_date),
        KEY idx_audit_day_date (audit_date),
        KEY idx_audit_day_session (audit_session_id),
        KEY idx_audit_day_staff_open (staff_id, is_open, audit_date)
      ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
    `)
    await ensureColumn(null, 'audit_day_status', 'audit_session_id', 'INT NULL')
    await ensureColumn(null, 'audit_day_status', 'closed_at', 'DATETIME NULL')
    await ensureColumn(null, 'audit_day_status', 'closed_by_user_id', 'INT NULL')
    await ensureColumn(null, 'audit_day_status', 'copied_from_audit_date', 'DATE NULL')
    await ensureColumn(null, 'audit_day_status', 'completed_task_count', 'INT NULL')
    await ensureColumn(null, 'audit_day_status', 'total_task_count', 'INT NULL')
    await migrateLegacyDayRowsToSessions()
    await ensureAuditLockColumn()
  } catch (err) {
    console.warn('ensureAuditDayStatusTable:', err.message)
  }
  tablesEnsured = true
}

/** Assign orphan audit_day_status rows to individual closed/open sessions. */
async function migrateLegacyDayRowsToSessions() {
  const [orphans] = await db.execute(
    `SELECT id, staff_id, audit_date, is_open, closed_at, closed_by_user_id
     FROM audit_day_status
     WHERE audit_session_id IS NULL
     ORDER BY staff_id, audit_date`
  )
  for (const row of orphans) {
    const isOpen = Number(row.is_open) === 1
    const [sessResult] = await db.execute(
      `INSERT INTO audit_sessions (staff_id, status, started_at, closed_at, closed_by_user_id)
       VALUES (?, ?, ?, ?, ?)`,
      [
        row.staff_id,
        isOpen ? 'OPEN' : 'CLOSED',
        `${formatAuditDate(row.audit_date)} 00:00:00`,
        isOpen ? null : row.closed_at,
        isOpen ? null : row.closed_by_user_id
      ]
    )
    await db.execute('UPDATE audit_day_status SET audit_session_id = ? WHERE id = ?', [
      sessResult.insertId,
      row.id
    ])
  }
}

function formatAuditDate(d) {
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

function mapPeriodSession(row, dates = []) {
  if (!row) return null
  const status = row.session_status || (Number(row.is_open) === 1 ? 'OPEN' : 'CLOSED')
  return {
    audit_session_id: row.audit_session_id != null ? Number(row.audit_session_id) : null,
    staff_id: Number(row.staff_id),
    audit_date: formatAuditDate(row.audit_date),
    status,
    is_open: status === 'OPEN',
    session_dates: dates.map(formatAuditDate).filter(Boolean),
    session_started_at: row.session_started_at || null,
    closed_at: row.session_closed_at || row.closed_at || null,
    closed_by_user_id:
      row.session_closed_by_user_id != null
        ? Number(row.session_closed_by_user_id)
        : row.closed_by_user_id != null
          ? Number(row.closed_by_user_id)
          : null,
    closed_by_username: row.closed_by_username || null,
    copied_from_audit_date: row.copied_from_audit_date
      ? formatAuditDate(row.copied_from_audit_date)
      : null,
    completed_task_count:
      row.completed_task_count != null ? Number(row.completed_task_count) : null,
    total_task_count: row.total_task_count != null ? Number(row.total_task_count) : null,
    updated_at: row.updated_at || null
  }
}

/** True when this audit row has already been acted on for the selected day. */
function isAuditRowTouched(auditRow) {
  if (!auditRow || auditRow.id == null) return false
  if (String(auditRow.raw_status ?? auditRow.status ?? '').toLowerCase() === 'completed') return true
  if (auditRow.raw_last_audited_at != null || auditRow.last_audited_at != null) return true
  if (auditRow.raw_audited_by_user_id != null || auditRow.audited_by_user_id != null) return true
  return false
}

async function getSessionDates(sessionId, conn) {
  const executor = conn || db
  const [rows] = await executor.execute(
    `SELECT audit_date FROM audit_day_status
     WHERE audit_session_id = ?
     ORDER BY audit_date ASC`,
    [sessionId]
  )
  return rows.map((r) => formatAuditDate(r.audit_date))
}

async function getOpenAuditSession(staffId, conn) {
  await ensureAuditDayStatusTable()
  const sid = Number(staffId)
  if (!Number.isFinite(sid) || sid <= 0) return null
  const executor = conn || db
  const [rows] = await executor.execute(
    `SELECT s.*, u.username AS closed_by_username
     FROM audit_sessions s
     LEFT JOIN users u ON u.id = s.closed_by_user_id
     WHERE s.staff_id = ? AND s.status = 'OPEN'
     ORDER BY s.id DESC
     LIMIT 1`,
    [sid]
  )
  return rows.length ? rows[0] : null
}

async function getAuditDayWithSession(staffId, auditDate, conn) {
  await ensureAuditDayStatusTable()
  const sid = Number(staffId)
  const day = formatAuditDate(auditDate)
  if (!Number.isFinite(sid) || sid <= 0 || !day) return null

  const executor = conn || db
  const [rows] = await executor.execute(
    `SELECT
       ads.*,
       s.status AS session_status,
       s.started_at AS session_started_at,
       s.closed_at AS session_closed_at,
       s.closed_by_user_id AS session_closed_by_user_id,
       u.username AS closed_by_username
     FROM audit_day_status ads
     LEFT JOIN audit_sessions s ON s.id = ads.audit_session_id
     LEFT JOIN users u ON u.id = s.closed_by_user_id
     WHERE ads.staff_id = ? AND ads.audit_date = ?
     LIMIT 1`,
    [sid, day]
  )
  if (!rows.length) return null
  const row = rows[0]
  const dates = row.audit_session_id
    ? await getSessionDates(row.audit_session_id, executor)
    : []
  return { row, session: mapPeriodSession(row, dates) }
}

async function getAuditSessionRow(staffId, auditDate, conn) {
  const result = await getAuditDayWithSession(staffId, auditDate, conn)
  if (!result) return null
  return { ...result.row, session_dates: result.session?.session_dates || [] }
}

async function isDateInClosedSession(staffId, auditDate, conn) {
  const wrapped = await getAuditDayWithSession(staffId, auditDate, conn)
  if (!wrapped) return false
  return wrapped.session?.status === 'CLOSED'
}

/** OPEN when the date is not part of a CLOSED audit period. */
async function getAuditDayOpen(staffId, auditDate) {
  const wrapped = await getAuditDayWithSession(staffId, auditDate)
  if (!wrapped) return true
  return wrapped.session?.status === 'OPEN'
}

async function countTaskStatesForDate(staffId, auditDate, conn) {
  const sid = Number(staffId)
  const day = formatAuditDate(auditDate)
  if (!Number.isFinite(sid) || sid <= 0 || !day) {
    return { total_task_count: 0, completed_task_count: 0, pending_task_count: 0 }
  }

  const executor = conn || db
  const [rows] = await executor.execute(
    `SELECT
       COUNT(DISTINCT task_id) AS total_task_count,
       COUNT(DISTINCT CASE WHEN status = 'completed' THEN task_id END) AS completed_task_count
     FROM audits
     WHERE staff_id = ?
       AND DATE_FORMAT(COALESCE(audit_date, DATE(created_at)), '%Y-%m-%d') = ?`,
    [sid, day]
  )
  const total = Number(rows[0]?.total_task_count || 0)
  const completed = Number(rows[0]?.completed_task_count || 0)
  return {
    total_task_count: total,
    completed_task_count: completed,
    pending_task_count: Math.max(0, total - completed)
  }
}

async function refreshSessionTaskCounts(staffId, auditDate, conn) {
  const counts = await countTaskStatesForDate(staffId, auditDate, conn)
  const sid = Number(staffId)
  const day = formatAuditDate(auditDate)
  const executor = conn || db
  await executor.execute(
    `UPDATE audit_day_status
     SET completed_task_count = ?, total_task_count = ?, updated_at = NOW()
     WHERE staff_id = ? AND audit_date = ?`,
    [counts.completed_task_count, counts.total_task_count, sid, day]
  )
  return counts
}

async function hasAuditRowsForDate(staffId, auditDate, conn) {
  const counts = await countTaskStatesForDate(staffId, auditDate, conn)
  return counts.total_task_count > 0
}

async function createAuditSession(staffId, userId, conn) {
  const sid = Number(staffId)
  const executor = conn || db
  const [result] = await executor.execute(
    `INSERT INTO audit_sessions (staff_id, status, started_at)
     VALUES (?, 'OPEN', NOW())`,
    [sid]
  )
  return Number(result.insertId)
}

async function attachDateToSession(staffId, auditDate, sessionId, userId, conn) {
  const sid = Number(staffId)
  const day = formatAuditDate(auditDate)
  const executor = conn || db

  await executor.execute(
    `INSERT INTO audit_day_status (
       staff_id, audit_date, audit_session_id, is_open, updated_at, updated_by_user_id,
       closed_at, closed_by_user_id
     ) VALUES (?, ?, ?, 1, NOW(), ?, NULL, NULL)`,
    [sid, day, sessionId, userId || null]
  )

  await refreshSessionTaskCounts(sid, day, executor)
  const wrapped = await getAuditDayWithSession(sid, day, executor)
  return wrapped
}

/**
 * Ensure the selected date belongs to an audit period (session).
 * - Date already in a session → return it (OPEN or CLOSED).
 * - Staff has OPEN session → add this date to that session (separate task rows per date).
 * - No OPEN session → create a new session for this date.
 */
async function ensureAuditSessionForDate(staffId, auditDate, userId = null) {
  await ensureAuditDayStatusTable()
  const sid = Number(staffId)
  const day = formatAuditDate(auditDate)
  if (!Number.isFinite(sid) || sid <= 0 || !day) {
    throw Object.assign(new Error('staff_id and audit_date are required'), { statusCode: 400 })
  }

  const existing = await getAuditDayWithSession(sid, day)
  if (existing) {
    const counts = await countTaskStatesForDate(sid, day)
    const initType = existing.session?.status === 'CLOSED' ? 'closed_session' : 'existing'
    return {
      init_type: initType,
      session: existing.session,
      ...counts
    }
  }

  const connection = await db.getConnection()
  try {
    await connection.beginTransaction()

    const locked = await getAuditDayWithSession(sid, day, connection)
    if (locked) {
      await connection.commit()
      const counts = await countTaskStatesForDate(sid, day)
      return {
        init_type: locked.session?.status === 'CLOSED' ? 'closed_session' : 'existing',
        session: locked.session,
        ...counts
      }
    }

    if (await hasAuditRowsForDate(sid, day, connection)) {
      const sessionId = await createAuditSession(sid, userId, connection)
      const wrapped = await attachDateToSession(sid, day, sessionId, userId, connection)
      await connection.commit()
      return {
        init_type: 'existing',
        session: wrapped.session,
        ...(await countTaskStatesForDate(sid, day))
      }
    }

    const openSession = await getOpenAuditSession(sid, connection)
    if (openSession) {
      const wrapped = await attachDateToSession(
        sid,
        day,
        Number(openSession.id),
        userId,
        connection
      )
      await connection.commit()
      return {
        init_type: 'added_to_period',
        session: wrapped.session,
        ...(await countTaskStatesForDate(sid, day))
      }
    }

    const sessionId = await createAuditSession(sid, userId, connection)
    const wrapped = await attachDateToSession(sid, day, sessionId, userId, connection)
    await connection.commit()
    return {
      init_type: 'fresh',
      session: wrapped.session,
      ...(await countTaskStatesForDate(sid, day))
    }
  } catch (err) {
    await connection.rollback()
    throw err
  } finally {
    connection.release()
  }
}

/**
 * Close only the selected day. When its session also holds other days, the day is moved to a
 * session of its own that is closed; the other days stay open in the original session.
 * Tasks audited on the day are locked (audits.locked_session_id); tasks not yet audited stay
 * open and can be audited later, which starts a new session for that day.
 */
async function closeAuditSession(staffId, auditDate, userId) {
  await ensureAuditDayStatusTable()
  const sid = Number(staffId)
  const day = formatAuditDate(auditDate)
  if (!Number.isFinite(sid) || sid <= 0 || !day) {
    throw Object.assign(new Error('staff_id and audit_date are required'), { statusCode: 400 })
  }

  let wrapped = await getAuditDayWithSession(sid, day)
  if (!wrapped) {
    await ensureAuditSessionForDate(sid, day, userId)
    wrapped = await getAuditDayWithSession(sid, day)
  }
  if (!wrapped?.row?.audit_session_id) {
    throw Object.assign(new Error('Audit session not found for this date'), { statusCode: 404 })
  }

  const sessionId = Number(wrapped.row.audit_session_id)
  const [sessionRows] = await db.execute('SELECT * FROM audit_sessions WHERE id = ? LIMIT 1', [
    sessionId
  ])
  if (!sessionRows.length) {
    throw Object.assign(new Error('Audit session not found'), { statusCode: 404 })
  }
  if (sessionRows[0].status === 'CLOSED') {
    throw Object.assign(
      new Error('This audit period is already closed and cannot be modified or reopened.'),
      { statusCode: 409 }
    )
  }

  const connection = await db.getConnection()
  let closeSessionId = sessionId
  try {
    await connection.beginTransaction()
    await connection.execute(
      'SELECT id FROM audit_day_status WHERE staff_id = ? AND audit_date = ? FOR UPDATE',
      [sid, day]
    )
    const sessionDates = await getSessionDates(sessionId, connection)
    if (sessionDates.some((d) => d !== day)) {
      // The session also holds other days: give this day its own session, so only it is closed
      closeSessionId = await createAuditSession(sid, userId, connection)
      await connection.execute(
        'UPDATE audit_day_status SET audit_session_id = ? WHERE staff_id = ? AND audit_date = ?',
        [closeSessionId, sid, day]
      )
    }

    await refreshSessionTaskCounts(sid, day, connection)

    await connection.execute(
      `UPDATE audit_sessions
       SET status = 'CLOSED', closed_at = NOW(), closed_by_user_id = ?
       WHERE id = ?`,
      [userId || null, closeSessionId]
    )

    await connection.execute(
      `UPDATE audit_day_status
       SET is_open = 0, closed_at = NOW(), closed_by_user_id = ?, updated_at = NOW(), updated_by_user_id = ?
       WHERE staff_id = ? AND audit_date = ?`,
      [userId || null, userId || null, sid, day]
    )

    // Lock only the tasks audited on this day; untouched tasks stay open for a later session
    await connection.execute(
      `UPDATE audits
       SET locked_session_id = ?
       WHERE staff_id = ?
         AND DATE_FORMAT(COALESCE(audit_date, DATE(created_at)), '%Y-%m-%d') = ?
         AND locked_session_id IS NULL
         AND ${TOUCHED_AUDIT_SQL('audits')}`,
      [closeSessionId, sid, day]
    )
    await connection.commit()
  } catch (err) {
    await connection.rollback()
    throw err
  } finally {
    connection.release()
  }

  const closedWrapped = await getAuditDayWithSession(sid, day)
  const dayCounts = await countTaskStatesForDate(sid, day)

  return {
    ...closedWrapped.session,
    staff_id: sid,
    audit_date: day,
    is_open: false,
    status: 'CLOSED',
    closed_dates: [day],
    ...dayCounts
  }
}

async function setAuditDayOpen(staffId, auditDate, isOpen, userId) {
  if (isOpen) {
    throw Object.assign(
      new Error('Closed audit periods cannot be reopened. Select a new date to start a new period.'),
      { statusCode: 409 }
    )
  }
  return closeAuditSession(staffId, auditDate, userId)
}

async function loadAuditDayOpenMap(staffIds, month) {
  await ensureAuditDayStatusTable()
  const ids = [...new Set((staffIds || []).map(Number).filter((id) => Number.isFinite(id) && id > 0))]
  const map = new Map()
  if (!ids.length || !month || !/^\d{4}-\d{2}$/.test(String(month))) return map

  const placeholders = ids.map(() => '?').join(',')
  const [rows] = await db.execute(
    `SELECT ads.staff_id, ads.audit_date, ads.is_open, s.status AS session_status
     FROM audit_day_status ads
     LEFT JOIN audit_sessions s ON s.id = ads.audit_session_id
     WHERE ads.staff_id IN (${placeholders})
       AND DATE_FORMAT(ads.audit_date, '%Y-%m') = ?`,
    [...ids, month]
  )

  for (const row of rows) {
    const key = `${row.staff_id}_${formatAuditDate(row.audit_date)}`
    const open = row.session_status === 'OPEN' && Number(row.is_open) === 1
    map.set(key, open)
  }
  return map
}

async function loadAuditSessionMap(staffIds, month) {
  await ensureAuditDayStatusTable()
  const ids = [...new Set((staffIds || []).map(Number).filter((id) => Number.isFinite(id) && id > 0))]
  const map = new Map()
  if (!ids.length || !month || !/^\d{4}-\d{2}$/.test(String(month))) return map

  const placeholders = ids.map(() => '?').join(',')
  const [rows] = await db.execute(
    `SELECT
       ads.*,
       s.status AS session_status,
       s.started_at AS session_started_at,
       s.closed_at AS session_closed_at,
       s.closed_by_user_id AS session_closed_by_user_id,
       u.username AS closed_by_username
     FROM audit_day_status ads
     LEFT JOIN audit_sessions s ON s.id = ads.audit_session_id
     LEFT JOIN users u ON u.id = s.closed_by_user_id
     WHERE ads.staff_id IN (${placeholders})
       AND DATE_FORMAT(ads.audit_date, '%Y-%m') = ?`,
    [...ids, month]
  )

  const datesBySession = new Map()
  for (const row of rows) {
    if (!row.audit_session_id) continue
    const sid = Number(row.audit_session_id)
    if (!datesBySession.has(sid)) datesBySession.set(sid, [])
    datesBySession.get(sid).push(formatAuditDate(row.audit_date))
  }

  for (const row of rows) {
    const key = `${row.staff_id}_${formatAuditDate(row.audit_date)}`
    const dates = row.audit_session_id
      ? (datesBySession.get(Number(row.audit_session_id)) || []).sort()
      : []
    map.set(key, mapPeriodSession(row, dates))
  }
  return map
}

/**
 * A day whose session is CLOSED gets a new OPEN session (the staff's open session if there is
 * one, else a new one) when someone audits one of its remaining (unlocked) tasks.
 */
async function reopenDayWithNewSession(staffId, auditDate, userId) {
  await ensureAuditDayStatusTable()
  const sid = Number(staffId)
  const day = formatAuditDate(auditDate)
  if (!Number.isFinite(sid) || sid <= 0 || !day) return

  const existing = await getAuditDayWithSession(sid, day)
  if (!existing) {
    await ensureAuditSessionForDate(sid, day, userId)
    return
  }
  if (existing.session?.status !== 'CLOSED') return

  const connection = await db.getConnection()
  try {
    await connection.beginTransaction()
    const [rows] = await connection.execute(
      `SELECT ads.id, s.status AS session_status
       FROM audit_day_status ads
       LEFT JOIN audit_sessions s ON s.id = ads.audit_session_id
       WHERE ads.staff_id = ? AND ads.audit_date = ?
       FOR UPDATE`,
      [sid, day]
    )
    if (rows.length && rows[0].session_status === 'CLOSED') {
      const open = await getOpenAuditSession(sid, connection)
      const sessionId = open ? Number(open.id) : await createAuditSession(sid, userId, connection)
      await connection.execute(
        `UPDATE audit_day_status
         SET audit_session_id = ?, is_open = 1, closed_at = NULL, closed_by_user_id = NULL,
             updated_at = NOW(), updated_by_user_id = ?
         WHERE id = ?`,
        [sessionId, userId || null, rows[0].id]
      )
    }
    await connection.commit()
  } catch (err) {
    await connection.rollback()
    throw err
  } finally {
    connection.release()
  }
}

/**
 * Block changes to a task audited in a session that was closed (locked_session_id set).
 * Other tasks of the day stay editable; on a closed day the change starts a new session.
 */
async function assertAuditChangeAllowed({ staffId, auditDate, auditRow, userId = null }) {
  await ensureAuditDayStatusTable()
  let lockedSessionId = auditRow?.locked_session_id
  if (lockedSessionId === undefined && auditRow?.id != null) {
    const [rows] = await db.execute('SELECT locked_session_id FROM audits WHERE id = ? LIMIT 1', [
      auditRow.id
    ])
    lockedSessionId = rows[0]?.locked_session_id ?? null
  }
  if (lockedSessionId != null) {
    throw Object.assign(
      new Error('This task was audited in a closed session. It is locked and cannot be changed.'),
      { statusCode: 403 }
    )
  }
  await reopenDayWithNewSession(staffId, auditDate, userId)
  return { allowed: true, audit_day_open: true }
}

function enrichAuditRowWithDayStatus(auditRow, dayOpen, sessionMeta = {}) {
  const touched = isAuditRowTouched(auditRow)
  const closed = dayOpen === false
  return {
    ...auditRow,
    audit_day_open: dayOpen !== false,
    audit_session_status: closed ? 'CLOSED' : 'OPEN',
    audit_session_id: sessionMeta.audit_session_id || null,
    audit_session_dates: sessionMeta.session_dates || [],
    // Per task: only lines audited in a closed session are locked
    audit_locked: auditRow?.locked_session_id != null,
    audit_touched: touched,
    audit_session_init: sessionMeta.init_type || null,
    audit_session_copied_from: sessionMeta.copied_from_audit_date || null,
    audit_session_closed_at: sessionMeta.closed_at || null,
    audit_session_closed_by: sessionMeta.closed_by_username || null
  }
}

module.exports = {
  ensureAuditDayStatusTable,
  formatAuditDate,
  isAuditRowTouched,
  getAuditDayOpen,
  getAuditSessionRow,
  getOpenAuditSession,
  ensureAuditSessionForDate,
  closeAuditSession,
  setAuditDayOpen,
  loadAuditDayOpenMap,
  loadAuditSessionMap,
  countTaskStatesForDate,
  assertAuditChangeAllowed,
  reopenDayWithNewSession,
  enrichAuditRowWithDayStatus,
  isDateInClosedSession,
  getSessionDates
}
