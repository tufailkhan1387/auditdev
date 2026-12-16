const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const crypto = require('crypto')
const { body, validationResult, param } = require('express-validator')
const db = require('../config/database')

exports.validators = {
  login: [
    body('email').isEmail().withMessage('Valid email is required'),
    body('password').isLength({ min: 6 }).withMessage('Password is required')
  ],
  forgot: [body('email').isEmail().withMessage('Valid email is required')],
  reset: [
    param('token').isString().notEmpty(),
    body('password').isLength({ min: 6 }).withMessage('Password must be 6+ chars'),
    body('confirmPassword').custom((v, { req }) => v === req.body.password).withMessage('Passwords do not match')
  ]
}

exports.getLogin = (req, res) => {
  res.render('login', { layout: false, error: null, success: null, email: '' })
}

exports.postLogin = async (req, res) => {
  const errors = validationResult(req)
  if (!errors.isEmpty()) {
    return res.status(400).render('login', { layout: false, error: errors.array()[0].msg, success: null, email: req.body.email || '' })
  }
  const { email, password } = req.body
  try {
    const [rows] = await db.execute('SELECT * FROM users WHERE email = ?', [email])
    if (rows.length === 0) {
      return res.status(400).render('login', { layout: false, error: 'Invalid credentials', success: null, email })
    }
    const user = rows[0]
    const ok = await bcrypt.compare(password, user.password)
    if (!ok) {
      return res.status(400).render('login', { layout: false, error: 'Invalid credentials', success: null, email })
    }
    const token = jwt.sign(
      { id: user.id, email: user.email, role: user.role_id },
      process.env.JWT_SECRET || 'your-secret-key',
      { expiresIn: '1d' }
    )
    res.cookie(process.env.COOKIE_NAME || 'auth_token', token, {
      httpOnly: true,
      secure: String(process.env.COOKIE_SECURE).toLowerCase() === 'true',
      sameSite: 'lax',
      maxAge: 24 * 60 * 60 * 1000
    })
    return res.redirect('/profile')
  } catch (err) {
    console.error(err)
    return res.status(500).render('login', { layout: false, error: 'Server error', success: null, email })
  }
}

exports.getForgot = (req, res) => {
  res.render('forgot', { layout: false, error: null, success: null })
}

exports.postForgot = async (req, res) => {
  const errors = validationResult(req)
  if (!errors.isEmpty()) {
    return res.status(400).render('forgot', { layout: false, error: errors.array()[0].msg, success: null })
  }
  const { email } = req.body
  try {
    const [rows] = await db.execute('SELECT id FROM users WHERE email = ?', [email])
    if (rows.length === 0) {
      // Do not reveal user existence
      return res.render('forgot', { layout: false, error: null, success: 'If the account exists, a reset link has been generated.' })
    }
    const userId = rows[0].id
    // Invalidate previous tokens
    await db.execute('UPDATE password_resets SET used = 1 WHERE user_id = ?', [userId])
    const rawToken = crypto.randomBytes(24).toString('hex')
    const tokenHash = crypto.createHash('sha256').update(rawToken).digest('hex')
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000)
    await db.execute(
      'INSERT INTO password_resets (user_id, token, expires_at, used) VALUES (?, ?, ?, 0)',
      [userId, tokenHash, expiresAt]
    )
    const resetLink = `${req.protocol}://${req.get('host')}/reset-password/${rawToken}`
    // Simulate email by logging
    console.log('Password reset link:', resetLink)
    return res.render('forgot', { layout: false, error: null, success: 'Reset link generated. Check server logs for the link (dev).' })
  } catch (err) {
    console.error(err)
    return res.status(500).render('forgot', { error: 'Server error', success: null })
  }
}

exports.getReset = (req, res) => {
  res.render('reset', { layout: false, error: null, success: null, token: req.params.token })
}

exports.postReset = async (req, res) => {
  const errors = validationResult(req)
  if (!errors.isEmpty()) {
    return res.status(400).render('reset', { layout: false, error: errors.array()[0].msg, success: null, token: req.params.token })
  }
  const { token } = req.params
  const { password } = req.body
  try {
    const tokenHash = crypto.createHash('sha256').update(token).digest('hex')
    const [rows] = await db.execute(
      'SELECT * FROM password_resets WHERE token = ? AND used = 0 AND expires_at > NOW()',
      [tokenHash]
    )
    if (rows.length === 0) {
      return res.status(400).render('reset', { layout: false, error: 'Invalid or expired token', success: null, token })
    }
    const reset = rows[0]
    const hashed = await bcrypt.hash(password, 10)
    await db.execute('UPDATE users SET password = ? WHERE id = ?', [hashed, reset.user_id])
    await db.execute('UPDATE password_resets SET used = 1 WHERE id = ?', [reset.id])
    return res.render('reset', { layout: false, error: null, success: 'Password updated. You can now login.', token: null })
  } catch (err) {
    console.error(err)
    return res.status(500).render('reset', { error: 'Server error', success: null, token })
  }
}

exports.getProfile = async (req, res) => {
  try {
    const [rows] = await db.execute(
      'SELECT u.id, u.username, u.email, r.name as role_name FROM users u LEFT JOIN roles r ON u.role_id = r.id WHERE u.id = ?',
      [req.user.id]
    )
    if (rows.length === 0) return res.redirect('/login')
    const user = rows[0]
    res.render('profile', { user, error: null, success: null })
  } catch (err) {
    console.error(err)
    res.redirect('/login')
  }
}

exports.postLogout = (req, res) => {
  res.clearCookie(process.env.COOKIE_NAME || 'auth_token', { httpOnly: true, sameSite: 'lax' })
  res.redirect('/login')
}

