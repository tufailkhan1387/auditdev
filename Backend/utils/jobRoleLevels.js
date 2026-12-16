const db = require('../config/database')

const UPGRADE_UNITS = ['days', 'months', 'years']

function todayStr() {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/** Normalize a DATE / text date to 'YYYY-MM-DD', or null. */
function toDateStr(value) {
  if (!value) return null
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
  }
  const m = String(value).trim().match(/^(\d{4})-(\d{2})-(\d{2})/)
  return m ? `${m[1]}-${m[2]}-${m[3]}` : null
}

/** Add N days/months/years to 'YYYY-MM-DD' (month ends are clamped, e.g. Jan 31 + 1 month = Feb 28). */
function addDuration(dateStr, value, unit) {
  const [y, m, d] = dateStr.split('-').map(Number)
  const n = Number(value) || 0
  let date
  if (unit === 'days') {
    date = new Date(Date.UTC(y, m - 1, d + n))
  } else {
    const months = unit === 'years' ? n * 12 : n
    const target = new Date(Date.UTC(y, m - 1 + months, 1))
    const lastDay = new Date(Date.UTC(target.getUTCFullYear(), target.getUTCMonth() + 1, 0)).getUTCDate()
    target.setUTCDate(Math.min(d, lastDay))
    date = target
  }
  return date.toISOString().slice(0, 10)
}

/** Map of job_role_id -> Map(level_number -> level row) */
async function loadLevelsByRole() {
  const [rows] = await db.execute('SELECT * FROM job_role_levels ORDER BY job_role_id, level_number')
  const byRole = new Map()
  for (const r of rows) {
    const roleId = Number(r.job_role_id)
    if (!byRole.has(roleId)) byRole.set(roleId, new Map())
    byRole.get(roleId).set(Number(r.level_number), r)
  }
  return byRole
}

/**
 * Work out a staff member's level from the time spent in each level.
 * Returns { level, since, nextUpgradeDate } — nextUpgradeDate is null at the last level
 * or when the current level has no upgrade duration.
 */
function computeLevel(roleLevels, currentLevel, sinceStr, today = todayStr()) {
  let level = Number(currentLevel) || 1
  let since = sinceStr
  if (!roleLevels || !since) return { level, since, nextUpgradeDate: null }
  // Guard against bad data looping forever
  for (let i = 0; i < 1000; i++) {
    const cur = roleLevels.get(level)
    const next = roleLevels.get(level + 1)
    if (!cur || !next || Number(cur.upgrade_after_value) <= 0) {
      return { level, since, nextUpgradeDate: null }
    }
    const due = addDuration(since, cur.upgrade_after_value, cur.upgrade_after_unit)
    if (due > today) return { level, since, nextUpgradeDate: due }
    level += 1
    since = due
  }
  return { level, since, nextUpgradeDate: null }
}

/** Move staff with a job role up to the level their time in level allows. Returns the number upgraded. */
async function autoUpgradeJobRoleLevels() {
  const levelsByRole = await loadLevelsByRole()
  const [staff] = await db.execute(
    'SELECT id, job_role_id, current_level, level_since, joining_date FROM staff WHERE job_role_id IS NOT NULL'
  )
  const today = todayStr()
  let upgraded = 0
  for (const s of staff) {
    const storedSince = toDateStr(s.level_since)
    const since = storedSince || toDateStr(s.joining_date) || today
    const result = computeLevel(levelsByRole.get(Number(s.job_role_id)), s.current_level, since, today)
    if (result.level !== Number(s.current_level) || result.since !== storedSince) {
      await db.execute('UPDATE staff SET current_level = ?, level_since = ? WHERE id = ?', [result.level, result.since, s.id])
      if (result.level !== Number(s.current_level)) upgraded++
    }
  }
  return upgraded
}

module.exports = {
  UPGRADE_UNITS,
  todayStr,
  toDateStr,
  addDuration,
  loadLevelsByRole,
  computeLevel,
  autoUpgradeJobRoleLevels
}
