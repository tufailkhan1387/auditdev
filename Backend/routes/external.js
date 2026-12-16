const express = require('express')
const router = express.Router()
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const db = require('../config/database')

let softDeleteColumnsEnsured = false

async function ensureUserSoftDeleteColumns() {
  if (softDeleteColumnsEnsured) return
  try {
    const [cols] = await db.execute(
      `SELECT COLUMN_NAME FROM information_schema.COLUMNS
       WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'users'
         AND COLUMN_NAME IN ('is_deleted', 'deleted_at')`
    )
    const have = new Set(cols.map((c) => c.COLUMN_NAME))
    if (!have.has('is_deleted')) {
      await db.execute(
        'ALTER TABLE users ADD COLUMN is_deleted TINYINT(1) NOT NULL DEFAULT 0'
      )
    }
    if (!have.has('deleted_at')) {
      await db.execute('ALTER TABLE users ADD COLUMN deleted_at DATETIME NULL')
    }
  } catch (err) {
    console.warn('ensureUserSoftDeleteColumns:', err.message)
  }
  softDeleteColumnsEnsured = true
}

function normalizeEmail(email) {
  return String(email || '')
    .trim()
    .toLowerCase()
}

function deriveUsername(username, email) {
  const fromBody = String(username || '').trim()
  if (fromBody) return fromBody.slice(0, 100)
  const local = String(email || '')
    .split('@')[0]
    .replace(/[^a-zA-Z0-9._-]/g, '')
    .slice(0, 80)
  return local || `user_${Date.now()}`
}

async function resolveDefaultRoleId(roleId, roleName) {
  if (roleId != null && String(roleId).trim() !== '') {
    const id = parseInt(roleId, 10)
    if (!Number.isFinite(id) || id <= 0) {
      throw Object.assign(new Error('role_id must be a positive integer'), { statusCode: 400 })
    }
    const [rows] = await db.execute('SELECT id, name FROM roles WHERE id = ? LIMIT 1', [id])
    if (!rows.length) {
      throw Object.assign(new Error('Invalid role_id'), { statusCode: 400 })
    }
    return rows[0]
  }

  const nameHint =
    String(roleName || process.env.EXTERNAL_SIGNUP_DEFAULT_ROLE || 'Staff').trim() || 'Staff'

  const [exact] = await db.execute(
    'SELECT id, name FROM roles WHERE LOWER(TRIM(name)) = LOWER(TRIM(?)) LIMIT 1',
    [nameHint]
  )
  if (exact.length) return exact[0]

  const [fuzzy] = await db.execute(
    'SELECT id, name FROM roles WHERE LOWER(name) LIKE ? ORDER BY id ASC LIMIT 1',
    [`%${nameHint.toLowerCase()}%`]
  )
  if (fuzzy.length) return fuzzy[0]

  throw Object.assign(
    new Error(`Default role "${nameHint}" not found. Create the role or pass role_id.`),
    { statusCode: 400 }
  )
}

function isSoftDeletedFlag(value) {
  if (value == null) return false
  if (value === true) return true
  if (typeof value === 'bigint') return value === 1n
  if (Buffer.isBuffer(value)) return value.length > 0 && value[0] === 1
  return Number(value) === 1 || String(value).trim() === '1'
}

async function findUserByEmail(email) {
  try {
    const [rows] = await db.execute(
      `SELECT u.id, u.username, u.email, u.role_id, u.branch_id, u.is_deleted, r.name AS role_name
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE LOWER(u.email) = ?
       LIMIT 1`,
      [email]
    )
    return rows[0] || null
  } catch (err) {
    // Column may not exist yet on older DBs
    if (err.code === 'ER_BAD_FIELD_ERROR') {
      const [rows] = await db.execute(
        `SELECT u.id, u.username, u.email, u.role_id, u.branch_id, r.name AS role_name
         FROM users u
         LEFT JOIN roles r ON r.id = u.role_id
         WHERE LOWER(u.email) = ?
         LIMIT 1`,
        [email]
      )
      return rows[0] ? { ...rows[0], is_deleted: 0 } : null
    }
    throw err
  }
}

async function reactivateUser(existing, { password, role, branchId, username, externalId }) {
  const hashedPassword = await bcrypt.hash(password, 10)
  let nextUsername = existing.username
  const wanted = String(username || '').trim()
  if (wanted && wanted !== existing.username) {
    const [taken] = await db.execute(
      'SELECT id FROM users WHERE username = ? AND id != ? LIMIT 1',
      [wanted, existing.id]
    )
    if (!taken.length) nextUsername = wanted.slice(0, 100)
  }

  await db.execute(
    `UPDATE users
     SET username = ?, password = ?, role_id = ?, branch_id = COALESCE(?, branch_id),
         is_deleted = 0, deleted_at = NULL
     WHERE id = ?`,
    [nextUsername, hashedPassword, role.id, branchId, existing.id]
  )

  return {
    message: 'User reactivated successfully',
    created: false,
    reactivated: true,
    user: {
      id: existing.id,
      username: nextUsername,
      email: existing.email,
      role_id: role.id,
      role: role.name,
      branch_id: branchId != null ? branchId : existing.branch_id
    },
    external_id: externalId
  }
}

/**
 * POST /api/external/register
 *
 * Called by another project when a user signs up there.
 * Body only — no auth headers required.
 *
 * If email already exists and is soft-deleted → recover/reactivate (no error).
 * If email already exists and is active → return existing user (no error).
 *
 * Body (JSON):
 *   email        (required)
 *   password     (required)
 *   username     (optional)
 *   role_id / role_name / branch_id / external_id (optional)
 */
router.post('/register', async (req, res) => {
  try {
    await ensureUserSoftDeleteColumns()

    const email = normalizeEmail(req.body?.email)
    const password = String(req.body?.password || '')
    const username = deriveUsername(req.body?.username, email)
    const branchIdRaw = req.body?.branch_id
    const externalId = req.body?.external_id != null ? String(req.body.external_id) : null

    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email is required' })
    }
    if (!password || password.length < 6) {
      return res.status(400).json({ error: 'password is required (min 6 characters)' })
    }

    let branchId = null
    if (branchIdRaw != null && String(branchIdRaw).trim() !== '') {
      const n = parseInt(branchIdRaw, 10)
      if (!Number.isFinite(n) || n <= 0) {
        return res.status(400).json({ error: 'branch_id must be a positive integer' })
      }
      const [branches] = await db.execute('SELECT id FROM branches WHERE id = ? LIMIT 1', [n])
      if (!branches.length) {
        return res.status(400).json({ error: 'Invalid branch_id' })
      }
      branchId = n
    }

    const role = await resolveDefaultRoleId(req.body?.role_id, req.body?.role_name)
    const roleNameLower = String(role.name || '').toLowerCase()
    if (roleNameLower.includes('super admin')) {
      return res.status(403).json({ error: 'Cannot create Super Admin via external signup API' })
    }

    const existing = await findUserByEmail(email)
    if (existing) {
      if (isSoftDeletedFlag(existing.is_deleted)) {
        const payload = await reactivateUser(existing, {
          password,
          role,
          branchId,
          username,
          externalId
        })
        return res.status(200).json(payload)
      }

      return res.status(200).json({
        message: 'User already exists',
        created: false,
        reactivated: false,
        user: {
          id: existing.id,
          username: existing.username,
          email: existing.email,
          role_id: existing.role_id,
          role: existing.role_name,
          branch_id: existing.branch_id
        },
        external_id: externalId
      })
    }

    let finalUsername = username
    const [byUsername] = await db.execute('SELECT id FROM users WHERE username = ? LIMIT 1', [
      finalUsername
    ])
    if (byUsername.length) {
      finalUsername = `${username}_${Date.now()}`.slice(0, 100)
    }

    const hashedPassword = await bcrypt.hash(password, 10)
    try {
      const [result] = await db.execute(
        'INSERT INTO users (username, email, password, role_id, branch_id, is_deleted, deleted_at) VALUES (?, ?, ?, ?, ?, 0, NULL)',
        [finalUsername, email, hashedPassword, role.id, branchId]
      )

      return res.status(201).json({
        message: 'User registered successfully',
        created: true,
        reactivated: false,
        user: {
          id: result.insertId,
          username: finalUsername,
          email,
          role_id: role.id,
          role: role.name,
          branch_id: branchId
        },
        external_id: externalId
      })
    } catch (insertErr) {
      // Race / soft-deleted miss: recover instead of throwing duplicate error
      if (insertErr.code === 'ER_DUP_ENTRY') {
        const again = await findUserByEmail(email)
        if (again) {
          if (isSoftDeletedFlag(again.is_deleted)) {
            const payload = await reactivateUser(again, {
              password,
              role,
              branchId,
              username: finalUsername,
              externalId
            })
            return res.status(200).json(payload)
          }
          return res.status(200).json({
            message: 'User already exists',
            created: false,
            reactivated: false,
            user: {
              id: again.id,
              username: again.username,
              email: again.email,
              role_id: again.role_id,
              role: again.role_name,
              branch_id: again.branch_id
            },
            external_id: externalId
          })
        }
      }
      throw insertErr
    }
  } catch (error) {
    if (error.statusCode) {
      return res.status(error.statusCode).json({ error: error.message })
    }
    console.error('External register failed:', error)
    return res.status(500).json({ error: 'Registration failed' })
  }
})

/**
 * POST /api/external/unsubscribe
 *
 * Soft-deletes the registered user by email (third-party unsubscribe).
 * Body only — no auth headers required.
 *
 * Body (JSON):
 *   email (required)
 *
 * Responses:
 *   200 — soft-deleted (or already soft-deleted)
 *   404 — no user with that email
 */
router.post('/unsubscribe', async (req, res) => {
  try {
    await ensureUserSoftDeleteColumns()

    const email = normalizeEmail(req.body?.email)
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email is required' })
    }

    const [rows] = await db.execute(
      `SELECT id, username, email, role_id, branch_id, is_deleted, deleted_at
       FROM users
       WHERE LOWER(email) = ?
       LIMIT 1`,
      [email]
    )

    if (!rows.length) {
      return res.status(404).json({ error: 'User not found' })
    }

    const user = rows[0]
    if (Number(user.is_deleted) === 1) {
      return res.status(200).json({
        message: 'User already unsubscribed',
        soft_deleted: true,
        already_deleted: true,
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          deleted_at: user.deleted_at
        }
      })
    }

    await db.execute(
      'UPDATE users SET is_deleted = 1, deleted_at = NOW() WHERE id = ?',
      [user.id]
    )

    const [updated] = await db.execute(
      'SELECT id, username, email, deleted_at FROM users WHERE id = ? LIMIT 1',
      [user.id]
    )

    return res.status(200).json({
      message: 'User unsubscribed successfully',
      soft_deleted: true,
      already_deleted: false,
      user: {
        id: updated[0].id,
        username: updated[0].username,
        email: updated[0].email,
        deleted_at: updated[0].deleted_at
      }
    })
  } catch (error) {
    console.error('External unsubscribe failed:', error)
    return res.status(500).json({ error: 'Unsubscribe failed' })
  }
})

/**
 * POST /api/external/subscribe
 *
 * Re-activates a soft-deleted user by email (third-party re-subscribe).
 * Body only — no auth headers required.
 *
 * Body (JSON):
 *   email (required)
 *
 * Responses:
 *   200 — reactivated (or already active)
 *   404 — no user with that email
 */
router.post('/subscribe', async (req, res) => {
  try {
    await ensureUserSoftDeleteColumns()

    const email = normalizeEmail(req.body?.email)
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email is required' })
    }

    const [rows] = await db.execute(
      `SELECT id, username, email, role_id, branch_id, is_deleted, deleted_at
       FROM users
       WHERE LOWER(email) = ?
       LIMIT 1`,
      [email]
    )

    if (!rows.length) {
      return res.status(404).json({ error: 'User not found' })
    }

    const user = rows[0]
    if (Number(user.is_deleted) !== 1) {
      return res.status(200).json({
        message: 'User already subscribed',
        subscribed: true,
        already_active: true,
        user: {
          id: user.id,
          username: user.username,
          email: user.email,
          role_id: user.role_id,
          branch_id: user.branch_id,
          deleted_at: null
        }
      })
    }

    await db.execute(
      'UPDATE users SET is_deleted = 0, deleted_at = NULL WHERE id = ?',
      [user.id]
    )

    return res.status(200).json({
      message: 'User subscribed successfully',
      subscribed: true,
      already_active: false,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role_id: user.role_id,
        branch_id: user.branch_id,
        deleted_at: null
      }
    })
  } catch (error) {
    console.error('External subscribe failed:', error)
    return res.status(500).json({ error: 'Subscribe failed' })
  }
})

/**
 * POST /api/external/login
 *
 * Passwordless login for third-party sites: lookup by email and issue JWT.
 * Body only — no auth headers required.
 *
 * Body (JSON):
 *   email (required)
 *
 * Responses:
 *   200 — token + user
 *   404 — email not found
 *   403 — soft-deleted / staff deactivated
 */
router.post('/login', async (req, res) => {
  try {
    await ensureUserSoftDeleteColumns()

    const email = normalizeEmail(req.body?.email)
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email is required' })
    }

    let users
    try {
      const [rows] = await db.execute(
        `SELECT u.*, r.id AS role_id, r.name AS role_name, r.permissions,
                b.id AS branch_id, b.name AS branch_name
         FROM users u
         LEFT JOIN roles r ON u.role_id = r.id
         LEFT JOIN branches b ON u.branch_id = b.id
         WHERE LOWER(u.email) = ?
         LIMIT 1`,
        [email]
      )
      users = rows
    } catch (err) {
      if (err.code !== 'ER_BAD_FIELD_ERROR') throw err
      const [rows] = await db.execute(
        `SELECT u.*, r.id AS role_id, r.name AS role_name, r.permissions,
                b.id AS branch_id, b.name AS branch_name
         FROM users u
         LEFT JOIN roles r ON u.role_id = r.id
         LEFT JOIN branches b ON u.branch_id = b.id
         WHERE LOWER(u.email) = ?
         LIMIT 1`,
        [email]
      )
      users = rows
    }

    if (!users.length) {
      return res.status(404).json({ error: 'User not found' })
    }

    const user = users[0]

    if (isSoftDeletedFlag(user.is_deleted)) {
      return res.status(403).json({
        error: 'This account has been unsubscribed and is no longer active.'
      })
    }

    const roleNameLower = String(user.role_name || '').toLowerCase()
    if (roleNameLower.includes('staff')) {
      try {
        const [staffRows] = await db.execute(
          'SELECT is_active FROM staff WHERE user_id = ? LIMIT 1',
          [user.id]
        )
        if (staffRows.length > 0 && Number(staffRows[0].is_active) === 0) {
          return res.status(403).json({
            error: 'Your account has been deactivated. Please contact your administrator.'
          })
        }
      } catch (staffCheckErr) {
        if (staffCheckErr.code !== 'ER_BAD_FIELD_ERROR') {
          console.warn('External login staff check:', staffCheckErr.message)
        }
      }
    }

    let permissions = user.permissions
    if (typeof permissions === 'string') {
      try {
        permissions = JSON.parse(permissions)
      } catch {
        permissions = []
      }
    }
    if (!Array.isArray(permissions)) permissions = []

    const isSuperAdmin =
      user.role_name && String(user.role_name).toLowerCase().includes('super admin')
    const branchIdForToken = isSuperAdmin ? null : (user.branch_id ?? null)

    const token = jwt.sign(
      {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role_name,
        roleId: user.role_id,
        branchId: branchIdForToken,
        permissions
      },
      process.env.JWT_SECRET || 'your-secret-key',
      { expiresIn: '24h' }
    )

    return res.status(200).json({
      message: 'Login successful',
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role_name,
        roleId: user.role_id,
        role_id: user.role_id,
        branchId: branchIdForToken,
        branchName: isSuperAdmin ? null : user.branch_name,
        permissions
      }
    })
  } catch (error) {
    console.error('External login failed:', error)
    return res.status(500).json({ error: 'Login failed' })
  }
})

/**
 * POST /api/external/force-delete
 *
 * Permanently deletes the user by email (hard delete — not soft-delete).
 * Body only — no auth headers required.
 *
 * Body (JSON):
 *   email (required)
 *
 * Responses:
 *   200 — permanently deleted
 *   404 — no user with that email
 *   403 — Super Admin cannot be force-deleted
 */
router.post('/force-delete', async (req, res) => {
  try {
    await ensureUserSoftDeleteColumns()

    const email = normalizeEmail(req.body?.email)
    if (!email || !email.includes('@')) {
      return res.status(400).json({ error: 'Valid email is required' })
    }

    const [rows] = await db.execute(
      `SELECT u.id, u.username, u.email, u.role_id, r.name AS role_name
       FROM users u
       LEFT JOIN roles r ON r.id = u.role_id
       WHERE LOWER(u.email) = ?
       LIMIT 1`,
      [email]
    )

    if (!rows.length) {
      return res.status(404).json({ error: 'User not found' })
    }

    const user = rows[0]
    const roleNameLower = String(user.role_name || '').toLowerCase()
    if (Number(user.role_id) === 1 || roleNameLower.includes('super admin')) {
      return res.status(403).json({ error: 'Cannot force-delete Super Admin account' })
    }

    const userId = user.id

    // Detach linked staff login (staff.user_id → users.id)
    try {
      await db.execute('UPDATE staff SET user_id = NULL WHERE user_id = ?', [userId])
    } catch (e) {
      if (e.code !== 'ER_BAD_FIELD_ERROR') {
        console.warn('force-delete staff unlink:', e.message)
      }
    }

    // Null optional audit references that may block DELETE (no ON DELETE SET NULL)
    const nullRefs = [
      'UPDATE audits SET audited_by_user_id = NULL WHERE audited_by_user_id = ?',
      'UPDATE audit_logs SET audited_by_user_id = NULL WHERE audited_by_user_id = ?',
      'UPDATE audit_day_status SET updated_by_user_id = NULL WHERE updated_by_user_id = ?',
      'UPDATE audit_day_status SET closed_by_user_id = NULL WHERE closed_by_user_id = ?',
      'UPDATE audit_sessions SET closed_by_user_id = NULL WHERE closed_by_user_id = ?'
    ]
    for (const sql of nullRefs) {
      try {
        await db.execute(sql, [userId])
      } catch (e) {
        if (e.code !== 'ER_BAD_FIELD_ERROR' && e.code !== 'ER_NO_SUCH_TABLE') {
          console.warn('force-delete null ref:', e.message)
        }
      }
    }

    await db.execute('DELETE FROM users WHERE id = ?', [userId])

    return res.status(200).json({
      message: 'User permanently deleted',
      force_deleted: true,
      user: {
        id: userId,
        username: user.username,
        email: user.email
      }
    })
  } catch (error) {
    if (error.code === 'ER_ROW_IS_REFERENCED_2' || error.code === 'ER_ROW_IS_REFERENCED') {
      return res.status(409).json({
        error:
          'Cannot force-delete this user because related records still reference them. Soft-delete (unsubscribe) instead, or remove related data first.'
      })
    }
    console.error('External force-delete failed:', error)
    return res.status(500).json({ error: 'Force delete failed' })
  }
})

module.exports = router
