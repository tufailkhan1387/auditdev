const jwt = require('jsonwebtoken')

// Verifies JWT from http-only cookie for SSR pages
module.exports = function requireAuth(req, res, next) {
  try {
    const token = req.cookies?.[process.env.COOKIE_NAME || 'auth_token']
    if (!token) {
      return res.redirect('/login')
    }
    const payload = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key')
    req.user = payload
    next()
  } catch (err) {
    return res.redirect('/login')
  }
}

