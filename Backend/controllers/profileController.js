const db = require('../config/database')

exports.showProfile = async (req, res) => {
  try {
    const [userRows] = await db.execute(
      'SELECT u.id, u.username, u.email, r.name as role_name FROM users u LEFT JOIN roles r ON u.role_id = r.id WHERE u.id = ?',
      [req.user.id]
    )
    if (userRows.length === 0) return res.redirect('/login')
    const user = userRows[0]

    // Assigned tasks via audits table
    const [taskRows] = await db.execute(
      `SELECT a.id, c.name as category_name, s.name as subcategory_name, t.level, t.points, a.status, a.earned_points
       FROM audits a
       LEFT JOIN categories c ON a.category_id = c.id
       LEFT JOIN subcategories s ON a.subcategory_id = s.id
       LEFT JOIN tasks t ON a.task_id = t.id
       WHERE a.staff_id = ?
       ORDER BY a.created_at DESC
       LIMIT 20`,
      [req.user.id]
    )

    // Rewards via earned_bonuses
    const [rewardRows] = await db.execute(
      `SELECT eb.id, b.name, b.reward, eb.points_at_earning, eb.earned_at
       FROM earned_bonuses eb
       LEFT JOIN bonuses b ON eb.bonus_id = b.id
       WHERE eb.staff_id = ?
       ORDER BY eb.earned_at DESC
       LIMIT 20`,
      [req.user.id]
    )

    res.render('dashboard/profile', {
      layout: 'layouts/main',
      user,
      tasks: taskRows,
      rewards: rewardRows,
      error: null,
      success: null
    })
  } catch (e) {
    console.error(e)
    res.redirect('/login')
  }
}

