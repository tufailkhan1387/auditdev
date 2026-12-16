const jwt = require('jsonwebtoken')

module.exports = function guestMiddleware(req, res, next) {
  try {
    const token = req.cookies?.[process.env.COOKIE_NAME || 'auth_token']
    if (!token) return next()
    jwt.verify(token, process.env.JWT_SECRET || 'your-secret-key')
    return res.redirect('/profile')
  } catch (e) {
    return next()
  }
}
