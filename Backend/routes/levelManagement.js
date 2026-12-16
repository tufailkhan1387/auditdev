const express = require('express')
const router = express.Router()
const db = require('../config/database')
const jwt = require('jsonwebtoken')
const { requirePermission, getUserRoleInfo } = require('../middleware/permissionMiddleware')
const { autoUpgradeJobRoleLevels } = require('../utils/jobRoleLevels')

function getUserFromRequest(req) {
  try {
    const header = req.headers.authorization || ''
    const tokenFromHeader = header.startsWith('Bearer ') ? header.substring(7) : ''
    const tokenFromCookie = req.cookies?.[process.env.COOKIE_NAME || 'auth_token'] || ''
    const raw = tokenFromHeader || tokenFromCookie
    if (!raw) return null
    return jwt.verify(raw, process.env.JWT_SECRET || 'your-secret-key')
  } catch {
    return null
  }
}

// Only Super Admin can create/update/delete levels
async function requireSuperAdmin(req, res, next) {
  try {
    const user = getUserFromRequest(req)
    if (!user || !user.id) return res.status(401).json({ error: 'Unauthorized' })
    let roleId = user.roleId ?? user.role_id
    let roleName = (user.role || '').toLowerCase()
    if (!roleId) {
      const roleInfo = await getUserRoleInfo(user.id)
      roleId = roleInfo.roleId
      roleName = (roleInfo.roleName || '').toLowerCase()
    }
    const isSuperAdmin = Number(roleId) === 1 || roleName === 'super admin' || roleName === 'superadmin' || (roleName && roleName.includes('super admin'))
    if (isSuperAdmin) return next()
    return res.status(403).json({ error: 'Forbidden', message: 'Only Super Admin can edit or delete levels.' })
  } catch (err) {
    console.error(err)
    return res.status(500).json({ error: 'Permission check failed' })
  }
}

// Default months required per level (kept in sync with UI/DB seeds)
const DEFAULT_MONTHS_BY_LEVEL = {
  1: 0,
  2: 6,
  3: 12,
  4: 18,
  5: 24,
  6: 30
}

function normalizeMonths(level, months) {
  const parsed = Number.parseInt(months, 10)
  if (!Number.isFinite(parsed) || parsed < 0) {
    return DEFAULT_MONTHS_BY_LEVEL[level] ?? 0
  }
  return parsed
}

// Get all level management settings
router.get('/', requirePermission('level_management.view'), async (req, res) => {
  try {
    const [levels] = await db.execute('SELECT * FROM level_management ORDER BY level ASC')
    res.json(levels)
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch level management settings' })
  }
})

// Get single level setting
router.get('/:id', requirePermission('level_management.view'), async (req, res) => {
  try {
    const [levels] = await db.execute('SELECT * FROM level_management WHERE id = ?', [req.params.id])
    if (levels.length === 0) {
      return res.status(404).json({ error: 'Level setting not found' })
    }
    res.json(levels[0])
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch level setting' })
  }
})

// Create or update level setting (Super Admin only)
router.post('/', requirePermission('level_management.create'), requireSuperAdmin, async (req, res) => {
  try {
    const { level, months_required, description, reward_amount } = req.body
    
    if (level < 1 || level > 6) {
      return res.status(400).json({ error: 'Level must be between 1 and 6' })
    }

    const monthsInt = normalizeMonths(level, months_required)
    const reward = Number.parseFloat(reward_amount ?? 0)
    const rewardSafe = Number.isFinite(reward) && reward >= 0 ? reward : 0

    // Check if level already exists
    const [existing] = await db.execute('SELECT * FROM level_management WHERE level = ?', [level])
    
    if (existing.length > 0) {
      // Update existing
      await db.execute(
        'UPDATE level_management SET months_required = ?, description = ?, reward_amount = ? WHERE level = ?',
        [monthsInt, description || null, rewardSafe, level]
      )
      res.json({ message: 'Level setting updated successfully' })
    } else {
      // Create new
      const [result] = await db.execute(
        'INSERT INTO level_management (level, months_required, description, reward_amount) VALUES (?, ?, ?, ?)',
        [level, monthsInt, description || null, rewardSafe]
      )
      res.status(201).json({ id: result.insertId, level, months_required: monthsInt, description, reward_amount: rewardSafe })
    }
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to create/update level setting' })
  }
})

// Update level setting (Super Admin only)
router.put('/:id', requirePermission('level_management.edit'), requireSuperAdmin, async (req, res) => {
  try {
    const { level, months_required, description, reward_amount } = req.body
    
    if (level < 1 || level > 6) {
      return res.status(400).json({ error: 'Level must be between 1 and 6' })
    }

    const monthsInt = normalizeMonths(level, months_required)
    const reward = Number.parseFloat(reward_amount ?? 0)
    const rewardSafe = Number.isFinite(reward) && reward >= 0 ? reward : 0

    await db.execute(
      'UPDATE level_management SET level = ?, months_required = ?, description = ?, reward_amount = ? WHERE id = ?',
      [level, monthsInt, description || null, rewardSafe, req.params.id]
    )
    res.json({ message: 'Level setting updated successfully' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to update level setting' })
  }
})

// Delete level setting (Super Admin only)
router.delete('/:id', requirePermission('level_management.delete'), requireSuperAdmin, async (req, res) => {
  try {
    await db.execute('DELETE FROM level_management WHERE id = ?', [req.params.id])
    res.json({ message: 'Level setting deleted successfully' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to delete level setting' })
  }
})

// Auto-upgrade staff levels (Super Admin only) — uses each job role's level durations
router.post('/auto-upgrade', requirePermission('level_management.edit'), requireSuperAdmin, async (req, res) => {
  try {
    const upgraded = await autoUpgradeJobRoleLevels()
    res.json({
      message: `Auto-upgrade completed. ${upgraded} staff member(s) upgraded.`,
      upgraded
    })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to auto-upgrade staff levels' })
  }
})

module.exports = router
module.exports.requireSuperAdmin = requireSuperAdmin
