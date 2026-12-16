const express = require('express')
const router = express.Router()
const db = require('../config/database')
const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const crypto = require('crypto')
const { sendMail } = require('../utils/mailer')

function getTokenFromReq(req) {
  const header = req.headers.authorization || ''
  const tokenFromHeader = header.startsWith('Bearer ') ? header.substring(7) : ''
  const tokenFromCookie = req.cookies?.[process.env.COOKIE_NAME || 'auth_token'] || ''
  return tokenFromHeader || tokenFromCookie || ''
}

// Login
router.post('/login', async (req, res) => {
  try {
    const { username, email, password } = req.body

    // Accept either username or email for login
    const identifier = (email && email.trim()) || (username && username.trim()) || ''
    const byEmail = identifier.includes('@')
    const sql = byEmail
      ? 'SELECT u.*, r.id as role_id, r.name as role_name, r.permissions, b.id as branch_id, b.name as branch_name FROM users u LEFT JOIN roles r ON u.role_id = r.id LEFT JOIN branches b ON u.branch_id = b.id WHERE u.email = ?'
      : 'SELECT u.*, r.id as role_id, r.name as role_name, r.permissions, b.id as branch_id, b.name as branch_name FROM users u LEFT JOIN roles r ON u.role_id = r.id LEFT JOIN branches b ON u.branch_id = b.id WHERE u.username = ?'
    const [users] = await db.execute(sql, [identifier])

    if (users.length === 0) {
      return res.status(401).json({ error: 'Invalid credentials' })
    }

    const user = users[0]

    // Soft-deleted via external unsubscribe — block login
    if (Number(user.is_deleted) === 1) {
      return res.status(403).json({
        error: 'This account has been unsubscribed and is no longer active.'
      })
    }

    const isValidPassword = await bcrypt.compare(password, user.password)

    if (!isValidPassword) {
      return res.status(401).json({ error: 'Invalid credentials' })
    }

    const roleNameLower = String(user.role_name || '').toLowerCase()
    if (roleNameLower.includes('staff')) {
      try {
        const [staffRows] = await db.execute(
          'SELECT is_active FROM staff WHERE user_id = ? LIMIT 1',
          [user.id]
        )
        if (staffRows.length > 0 && Number(staffRows[0].is_active) === 0) {
          return res.status(403).json({ error: 'Your account has been deactivated. Please contact your administrator.' })
        }
      } catch (staffCheckErr) {
        if (staffCheckErr.code !== 'ER_BAD_FIELD_ERROR') {
          console.warn('Staff active check failed:', staffCheckErr.message)
        }
      }
    }

    // Parse permissions safely if stored as JSON string
    let permissions = user.permissions
    if (typeof permissions === 'string') {
      try {
        permissions = JSON.parse(permissions)
      } catch {
        permissions = []
      }
    }

    // Ensure permissions is an array
    if (!Array.isArray(permissions)) {
      permissions = []
    }
    
    // Debug: Log permissions being sent
    console.log(`🔐 Login - User ID: ${user.id}, Role: ${user.role_name}, Role ID: ${user.role_id}, Permissions:`, permissions)

    // Super Admin must have branchId null so audits/dashboard etc. show correctly
    const isSuperAdmin = user.role_name && String(user.role_name).toLowerCase().includes('super admin')
    const branchIdForToken = isSuperAdmin ? null : (user.branch_id ?? null)

    const token = jwt.sign(
      { 
        id: user.id, 
        username: user.username, 
        role: user.role_name,
        roleId: user.role_id, // Add roleId to JWT for easier checking
        branchId: branchIdForToken,
        permissions: permissions // Include permissions in JWT
      },
      process.env.JWT_SECRET || 'your-secret-key',
      { expiresIn: '24h' }
    )

    // Also set HTTP-only cookie so cookie-based flows work
    res.cookie(process.env.COOKIE_NAME || 'auth_token', token, {
      httpOnly: true,
      secure: String(process.env.COOKIE_SECURE).toLowerCase() === 'true',
      sameSite: 'lax',
      maxAge: 24 * 60 * 60 * 1000,
      path: '/',
    })

    res.json({
      token,
      user: {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role_name,
        roleId: user.role_id,
        role_id: user.role_id, // Include both formats for compatibility
        branchId: branchIdForToken,
        branchName: isSuperAdmin ? null : user.branch_name,
        permissions
      }
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Login failed' })
  }
})

// Register (enforce single Super Admin)
router.post('/register', async (req, res) => {
  try {
    const { username, email, password, role_id, branch_id } = req.body

    // Check if user exists
    const [existing] = await db.execute('SELECT * FROM users WHERE username = ? OR email = ?', [username, email])
    if (existing.length > 0) {
      return res.status(400).json({ error: 'Username or email already exists' })
    }

    // If creating a Super Admin, ensure none exists already
    if (role_id) {
      const [roles] = await db.execute('SELECT * FROM roles WHERE id = ?', [role_id])
      if (roles.length === 0) {
        return res.status(400).json({ error: 'Invalid role_id' })
      }
      const isSuperAdmin = String(roles[0].name).toLowerCase() === 'super admin'
      if (isSuperAdmin) {
        const [countRows] = await db.execute('SELECT COUNT(*) AS cnt FROM users WHERE role_id = ?', [role_id])
        if ((countRows[0]?.cnt || 0) > 0) {
          return res.status(400).json({ error: 'A Super Admin already exists' })
        }
      }
    }

    const hashedPassword = await bcrypt.hash(password, 10)
    const [result] = await db.execute(
      'INSERT INTO users (username, email, password, role_id, branch_id) VALUES (?, ?, ?, ?, ?)',
      [username, email, hashedPassword, role_id, branch_id || null]
    )

    res.status(201).json({ message: 'User created successfully', id: result.insertId })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Registration failed' })
  }
})

/**
 * Forgot password with an emailed OTP:
 *   1) POST /forgot-password/request { email | username } -> 6-digit OTP emailed (valid 10 min)
 *   2) POST /forgot-password/confirm { email | username, otp, new_password } -> password changed
 * Demo OTP: when DEMO_OTP is set in .env (e.g. DEMO_OTP=123456), that code is also accepted,
 * for when email cannot be sent. Anyone who knows it can reset any account, so leave
 * DEMO_OTP unset on a live server unless you accept that.
 */
const OTP_TTL_MINUTES = 10
const OTP_MAX_ATTEMPTS = 5
const OTP_RESEND_SECONDS = 60
const GENERIC_OTP_ERROR = 'Invalid or expired OTP'

function demoOtp() {
  const v = String(process.env.DEMO_OTP || '').trim()
  return v || null
}

function hashOtp(salt, otp) {
  return crypto.createHash('sha256').update(`${salt}:${otp}`).digest('hex')
}

let passwordResetsEnsured = false
async function ensurePasswordResetsTable() {
  if (passwordResetsEnsured) return
  await db.execute(`
    CREATE TABLE IF NOT EXISTS password_resets (
      id INT AUTO_INCREMENT PRIMARY KEY,
      user_id INT NOT NULL,
      token VARCHAR(255) NOT NULL,
      expires_at DATETIME NOT NULL,
      used TINYINT(1) NOT NULL DEFAULT 0,
      created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE KEY unique_token (token),
      KEY fk_password_resets_user (user_id)
    ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4
  `)
  const [cols] = await db.execute(
    `SELECT COUNT(*) AS cnt FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'password_resets' AND COLUMN_NAME = 'attempts'`
  )
  if (Number(cols[0]?.cnt || 0) === 0) {
    await db.execute('ALTER TABLE password_resets ADD COLUMN attempts INT NOT NULL DEFAULT 0')
  }
  passwordResetsEnsured = true
}

async function findResetUser({ email, username }) {
  const value = String(email || username || '').trim()
  if (!value) return null
  const field = value.includes('@') ? 'email' : 'username'
  const [rows] = await db.execute(`SELECT id, username, email FROM users WHERE ${field} = ? LIMIT 1`, [value])
  return rows[0] || null
}

// Forgot password - step 1: email a 6-digit OTP
router.post('/forgot-password/request', async (req, res) => {
  // Same answer whether or not the account exists (no account enumeration)
  const answer = {
    message: 'If the account exists, an OTP has been sent to its email address.',
    demo_otp_enabled: Boolean(demoOtp())
  }
  try {
    const { email, username } = req.body || {}
    if (!email && !username) return res.status(400).json({ error: 'Provide email or username' })
    await ensurePasswordResetsTable()

    const user = await findResetUser({ email, username })
    if (!user || !user.email) return res.json(answer)

    // At most one OTP email per minute per account
    const [recent] = await db.execute(
      `SELECT id FROM password_resets
       WHERE user_id = ? AND used = 0 AND created_at > (NOW() - INTERVAL ${OTP_RESEND_SECONDS} SECOND)
       LIMIT 1`,
      [user.id]
    )
    if (recent.length) return res.json(answer)

    const otp = String(crypto.randomInt(0, 1000000)).padStart(6, '0')
    const salt = crypto.randomBytes(16).toString('hex')
    const expiresAt = new Date(Date.now() + OTP_TTL_MINUTES * 60 * 1000)
    await db.execute('UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0', [user.id])
    await db.execute(
      'INSERT INTO password_resets (user_id, token, expires_at, used, attempts) VALUES (?, ?, ?, 0, 0)',
      [user.id, `${salt}:${hashOtp(salt, otp)}`, expiresAt]
    )

    const result = await sendMail({
      to: user.email,
      subject: 'Your password reset code',
      text:
        `Hello ${user.username || ''},\n\n` +
        `Your password reset code is: ${otp}\n\n` +
        `It expires in ${OTP_TTL_MINUTES} minutes. If you did not ask for this, you can ignore this email.`,
      html:
        `<p>Hello ${String(user.username || '').replace(/[<>&"]/g, '')},</p>` +
        `<p>Your password reset code is:</p>` +
        `<p style="font-size:24px;font-weight:bold;letter-spacing:4px">${otp}</p>` +
        `<p>It expires in ${OTP_TTL_MINUTES} minutes. If you did not ask for this, you can ignore this email.</p>`
    })
    if (!result.sent) {
      console.warn(`Password reset OTP email not sent for user ${user.id}: ${result.error}`)
    }
    return res.json(answer)
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to send OTP' })
  }
})

// Forgot password - step 2: check the OTP and set the new password
router.post('/forgot-password/confirm', async (req, res) => {
  try {
    const { email, username, otp, new_password } = req.body || {}
    const code = String(otp || '').trim()
    if ((!email && !username) || !code || !new_password) {
      return res.status(400).json({ error: 'Provide email or username, otp and new_password' })
    }
    if (String(new_password).length < 6) {
      return res.status(400).json({ error: 'Password must be at least 6 characters' })
    }
    await ensurePasswordResetsTable()

    const user = await findResetUser({ email, username })
    if (!user) return res.status(400).json({ error: GENERIC_OTP_ERROR })

    const demo = demoOtp()
    let ok = false
    if (demo && code === demo) {
      ok = true
    } else {
      const [rows] = await db.execute(
        `SELECT id, token, attempts FROM password_resets
         WHERE user_id = ? AND used = 0 AND expires_at > NOW()
         ORDER BY id DESC LIMIT 1`,
        [user.id]
      )
      const reset = rows[0]
      if (!reset) return res.status(400).json({ error: GENERIC_OTP_ERROR })
      if (Number(reset.attempts) >= OTP_MAX_ATTEMPTS) {
        await db.execute('UPDATE password_resets SET used = 1 WHERE id = ?', [reset.id])
        return res.status(400).json({ error: 'Too many wrong attempts. Please request a new OTP.' })
      }
      const [salt, stored] = String(reset.token).split(':')
      const given = hashOtp(salt, code)
      ok =
        Boolean(salt && stored) &&
        stored.length === given.length &&
        crypto.timingSafeEqual(Buffer.from(stored), Buffer.from(given))
      if (!ok) {
        await db.execute('UPDATE password_resets SET attempts = attempts + 1 WHERE id = ?', [reset.id])
        return res.status(400).json({ error: GENERIC_OTP_ERROR })
      }
    }

    const hashed = await bcrypt.hash(String(new_password), 10)
    await db.execute('UPDATE users SET password = ? WHERE id = ?', [hashed, user.id])
    await db.execute('UPDATE password_resets SET used = 1 WHERE user_id = ? AND used = 0', [user.id])
    res.json({ message: 'Password has been reset successfully' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to reset password' })
  }
})

// Require valid JWT; returns payload or 401
function requireAuth(req, res, next) {
  const raw = getTokenFromReq(req)
  if (!raw) return res.status(401).json({ error: 'Unauthorized' })
  try {
    req.auth = jwt.verify(raw, process.env.JWT_SECRET || 'your-secret-key')
    next()
  } catch {
    return res.status(401).json({ error: 'Unauthorized' })
  }
}

// Change password (current user only; requires current password)
router.post('/change-password', requireAuth, async (req, res) => {
  try {
    const userId = req.auth.id
    const { current_password, new_password } = req.body
    if (!current_password || !new_password) {
      return res.status(400).json({ error: 'Current password and new password are required' })
    }
    if (String(new_password).length < 6) {
      return res.status(400).json({ error: 'New password must be at least 6 characters' })
    }
    const [users] = await db.execute('SELECT id, password FROM users WHERE id = ?', [userId])
    if (users.length === 0) return res.status(404).json({ error: 'User not found' })
    const valid = await bcrypt.compare(current_password, users[0].password)
    if (!valid) return res.status(400).json({ error: 'Current password is incorrect' })
    const hashed = await bcrypt.hash(new_password, 10)
    await db.execute('UPDATE users SET password = ? WHERE id = ?', [hashed, userId])
    res.json({ message: 'Password changed successfully' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to change password' })
  }
})

// Profile stats for current user: level (role), bonus, total assigned tasks, completed tasks
router.get('/profile-stats', requireAuth, async (req, res) => {
  try {
    const userId = req.auth.id
    const [userRows] = await db.execute(
      `SELECT u.id, r.name as role_name FROM users u
       LEFT JOIN roles r ON u.role_id = r.id WHERE u.id = ?`,
      [userId]
    )
    const roleName = userRows[0]?.role_name || 'N/A'
    let totalAssigned = 0
    let completedTasks = 0
    try {
      const [auditRows] = await db.execute(
        `SELECT 
           COUNT(*) as total_assigned,
           SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) as completed_tasks
         FROM audits WHERE audited_by_user_id = ?`,
        [userId]
      )
      totalAssigned = Number(auditRows[0]?.total_assigned || 0)
      completedTasks = Number(auditRows[0]?.completed_tasks || 0)
    } catch (auditErr) {
      if (auditErr.code !== 'ER_BAD_FIELD_ERROR') throw auditErr
    }
    res.json({
      level: roleName,
      bonus: 0,
      total_assigned_tasks: totalAssigned,
      completed_tasks: completedTasks
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch profile stats' })
  }
})

// Current authenticated user (supports cookie or Authorization header)
router.get('/me', async (req, res) => {
  try {
    const raw = getTokenFromReq(req)
    if (!raw) return res.status(401).json({ error: 'Unauthorized' })
    let payload
    try {
      payload = jwt.verify(raw, process.env.JWT_SECRET || 'your-secret-key')
    } catch {
      return res.status(401).json({ error: 'Unauthorized' })
    }
    const [users] = await db.execute(
      `SELECT u.*, r.name as role_name, r.permissions, b.id as branch_id, b.name as branch_name
       FROM users u
       LEFT JOIN roles r ON u.role_id = r.id
       LEFT JOIN branches b ON u.branch_id = b.id
       WHERE u.id = ?`,
      [payload.id]
    )
    if (users.length === 0) return res.status(404).json({ error: 'User not found' })
    const u = users[0]

    if (Number(u.is_deleted) === 1) {
      return res.status(403).json({
        error: 'This account has been unsubscribed and is no longer active.'
      })
    }

    let permissions = u.permissions
    if (typeof permissions === 'string') {
      try {
        permissions = JSON.parse(permissions)
      } catch {
        permissions = []
      }
    }
    if (!Array.isArray(permissions)) permissions = []

    const isSuperAdmin =
      u.role_name && String(u.role_name).toLowerCase().includes('super admin')

    return res.json({
      id: u.id,
      username: u.username,
      email: u.email,
      role_id: u.role_id,
      roleId: u.role_id,
      role_name: u.role_name,
      role: u.role_name,
      branch_id: isSuperAdmin ? null : u.branch_id,
      branchId: isSuperAdmin ? null : u.branch_id,
      branch_name: isSuperAdmin ? null : u.branch_name,
      branchName: isSuperAdmin ? null : u.branch_name,
      permissions
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to get current user' })
  }
})

module.exports = router

