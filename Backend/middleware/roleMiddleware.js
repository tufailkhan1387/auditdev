const db = require('../config/database')

// Ensures the logged-in user is superadmin
module.exports = async function roleMiddleware(req, res, next) {
  try {
    // req.user.id set by authMiddleware
    const [rows] = await db.execute(
      'SELECT r.name as role_name FROM users u LEFT JOIN roles r ON u.role_id = r.id WHERE u.id = ?',
      [req.user.id]
    )
    const roleName = String(rows[0]?.role_name || '').toLowerCase()
    if (roleName !== 'super admin' && roleName !== 'superadmin') {
      // For SSR, show error message
      return res.status(403).render('dashboard/branches', {
        user: { username: '', email: '', role_name: roleName },
        error: 'You are not authorized to create branches',
        success: null,
        branches: []
      })
    }
    next()
  } catch (e) {
    return res.redirect('/login')
  }
}
