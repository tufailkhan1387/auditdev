const bcrypt = require('bcryptjs')
const jwt = require('jsonwebtoken')
const crypto = require('crypto')
const { body, validationResult, param } = require('express-validator')
const db = require('../config/database')

exports.validators = {
  login: [body('email').isEmail(), body('password').isLength({ min: 6 })],
  forgot: [body('email').isEmail()],
  reset: [param('token').isString().notEmpty(), body('password').isLength({ min: 6 }), body('confirmPassword').custom((v, { req }) => v === req.body.password)]
}

exports.showLogin = (req, res) => res.render('auth/login', { layout: 'layouts/auth', error: null, success: null, email: '' })
exports.showForgot = (req, res) => res.render('auth/forgot-password', { layout: 'layouts/auth', error: null, success: null })
exports.showReset = (req, res) => res.render('auth/reset-password', { layout: 'layouts/auth', error: null, success: null, token: req.params.token })

exports.login = async (req, res) => {
  const errors = validationResult(req)
  if (!errors.isEmpty()) return res.status(400).render('auth/login', { layout: 'layouts/auth', error: errors.array()[0].msg, success: null, email: req.body.email || '' })
  const { email, password } = req.body
  const [rows] = await db.execute('SELECT u.*, r.name as role_name FROM users u LEFT JOIN roles r ON u.role_id = r.id WHERE u.email = ?', [email])
  if (rows.length === 0) return res.status(400).render('auth/login', { layout: 'layouts/auth', error: 'Invalid credentials', success: null, email })
  const user = rows[0]
  const ok = await bcrypt.compare(password, user.password)
  if (!ok) return res.status(400).render('auth/login', { layout: 'layouts/auth', error: 'Invalid credentials', success: null, email })
  const token = jwt.sign({ id: user.id, email: user.email, role: user.role_name }, process.env.JWT_SECRET || 'your-secret-key', { expiresIn: '1d' })
  res.cookie(process.env.COOKIE_NAME || 'auth_token', token, { httpOnly: true, secure: String(process.env.COOKIE_SECURE).toLowerCase() === 'true', sameSite: 'lax', maxAge: 86400000 })
  return res.redirect('/profile')
}

exports.forgot = async (req, res) => {
  const errors = validationResult(req)
  if (!errors.isEmpty()) return res.status(400).render('auth/forgot-password', { layout: 'layouts/auth', error: errors.array()[0].msg, success: null })
  const { email } = req.body
  const [rows] = await db.execute('SELECT id FROM users WHERE email = ?', [email])
  if (rows.length === 0) return res.render('auth/forgot-password', { layout: 'layouts/auth', error: null, success: 'If the account exists, a reset link has been generated.' })
  const userId = rows[0].id
  await db.execute('UPDATE password_resets SET used = 1 WHERE user_id = ?', [userId])
  const raw = crypto.randomBytes(24).toString('hex')
  const hash = crypto.createHash('sha256').update(raw).digest('hex')
  const exp = new Date(Date.now() + 30 * 60 * 1000)
  await db.execute('INSERT INTO password_resets (user_id, token, expires_at, used) VALUES (?, ?, ?, 0)', [userId, hash, exp])
  const link = `${req.protocol}://${req.get('host')}/reset-password/${raw}`
  console.log('Password reset link:', link)
  return res.render('auth/forgot-password', { layout: 'layouts/auth', error: null, success: 'Reset link generated (check server logs in dev).' })
}

exports.reset = async (req, res) => {
  const errors = validationResult(req)
  if (!errors.isEmpty()) return res.status(400).render('auth/reset-password', { layout: 'layouts/auth', error: errors.array()[0].msg, success: null, token: req.params.token })
  const raw = req.params.token
  const hash = crypto.createHash('sha256').update(raw).digest('hex')
  const [rows] = await db.execute('SELECT * FROM password_resets WHERE token = ? AND used = 0 AND expires_at > NOW()', [hash])
  if (rows.length === 0) return res.status(400).render('auth/reset-password', { layout: 'layouts/auth', error: 'Invalid or expired token', success: null, token: raw })
  const resetRow = rows[0]
  const hashed = await bcrypt.hash(req.body.password, 10)
  await db.execute('UPDATE users SET password = ? WHERE id = ?', [hashed, resetRow.user_id])
  await db.execute('UPDATE password_resets SET used = 1 WHERE id = ?', [resetRow.id])
  return res.render('auth/reset-password', { layout: 'layouts/auth', error: null, success: 'Password updated. You can now login.', token: null })
}

exports.logout = (req, res) => {
  res.clearCookie(process.env.COOKIE_NAME || 'auth_token', { httpOnly: true, sameSite: 'lax' })
  res.redirect('/login')
}

