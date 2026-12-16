const jwt = require('jsonwebtoken')

module.exports = function authMiddleware(req, res, next) {
  try {
    const token = req.cookies?.[process.env.COOKIE_NAME || 'auth_token']
    if (!token) return res.redirect('/login')
    const payload = jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key')
    req.user = payload
    next()
  } catch (e) {
    return res.redirect('/login')
  }
}

