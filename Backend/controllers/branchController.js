const { body, validationResult } = require('express-validator')
const db = require('../config/database')

exports.validators = {
  create: [
    body('name').isLength({ min: 2 }).withMessage('Branch name is required'),
    body('address').optional({ nullable: true }).isLength({ max: 500 })
  ]
}

exports.list = async (req, res) => {
  const [userRows] = await db.execute(
    'SELECT u.id, u.username, u.email, r.name as role_name FROM users u LEFT JOIN roles r ON u.role_id = r.id WHERE u.id = ?',
    [req.user.id]
  )
  const user = userRows[0] || { role_name: '' }
  const [rows] = await db.execute('SELECT * FROM branches ORDER BY created_at DESC')
  res.render('dashboard/branches', { layout: 'layouts/main', user, branches: rows, error: null, success: null })
}

exports.create = async (req, res) => {
  const errors = validationResult(req)
  if (!errors.isEmpty()) {
    const [rows] = await db.execute('SELECT * FROM branches ORDER BY created_at DESC')
    return res.status(400).render('dashboard/branches', { layout: 'layouts/main', user: { role_name: 'super admin' }, branches: rows, error: errors.array()[0].msg, success: null })
  }
  const { name, address, phone, email } = req.body
  await db.execute('INSERT INTO branches (name, address, phone, email) VALUES (?, ?, ?, ?)', [name, address || null, phone || null, email || null])
  const [rows] = await db.execute('SELECT * FROM branches ORDER BY created_at DESC')
  res.render('dashboard/branches', { layout: 'layouts/main', user: { role_name: 'super admin' }, branches: rows, error: null, success: 'Branch created successfully' })
}

