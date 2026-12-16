const express = require('express')
const router = express.Router()
const db = require('../config/database')
const { requirePermission } = require('../middleware/permissionMiddleware')
const { requireSuperAdmin } = require('./levelManagement')
const { UPGRADE_UNITS, autoUpgradeJobRoleLevels } = require('../utils/jobRoleLevels')

function cleanText(value) {
  const s = value == null ? '' : String(value).trim()
  return s || null
}

function parseLevelBody(body) {
  const levelNumber = Number.parseInt(body.level_number, 10)
  if (!Number.isFinite(levelNumber) || levelNumber < 1) {
    return { error: 'Level number must be 1 or higher' }
  }
  const points = Number.parseFloat(body.audit_points ?? 0)
  if (!Number.isFinite(points) || points < 0) {
    return { error: 'Audit points must be 0 or higher' }
  }
  const upgradeValue = Number.parseInt(body.upgrade_after_value ?? 0, 10)
  if (!Number.isFinite(upgradeValue) || upgradeValue < 0) {
    return { error: 'Upgrade duration must be 0 or higher' }
  }
  const unit = String(body.upgrade_after_unit || 'months').toLowerCase()
  if (!UPGRADE_UNITS.includes(unit)) {
    return { error: 'Upgrade unit must be days, months or years' }
  }
  return {
    values: {
      level_number: levelNumber,
      name: cleanText(body.name),
      audit_points: points,
      upgrade_after_value: upgradeValue,
      upgrade_after_unit: unit,
      description: cleanText(body.description)
    }
  }
}

function duplicateError(res, error, message) {
  if (error && error.code === 'ER_DUP_ENTRY') {
    res.status(400).json({ error: message })
    return true
  }
  return false
}

// List job roles with their levels
router.get('/', requirePermission('level_management.view'), async (req, res) => {
  try {
    const [roles] = await db.execute(
      `SELECT r.*,
        (SELECT COUNT(*) FROM staff s WHERE s.job_role_id = r.id) AS staff_count,
        (SELECT COUNT(*) FROM tasks t WHERE t.job_role_id = r.id) AS task_count
       FROM job_roles r ORDER BY r.name ASC`
    )
    const [levels] = await db.execute('SELECT * FROM job_role_levels ORDER BY job_role_id, level_number')
    const byRole = new Map()
    for (const l of levels) {
      const key = Number(l.job_role_id)
      if (!byRole.has(key)) byRole.set(key, [])
      byRole.get(key).push(l)
    }
    res.json(roles.map((r) => ({ ...r, levels: byRole.get(Number(r.id)) || [] })))
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch job roles' })
  }
})

// Create job role
router.post('/', requirePermission('level_management.create'), requireSuperAdmin, async (req, res) => {
  try {
    const name = cleanText(req.body.name)
    if (!name) return res.status(400).json({ error: 'Role name is required' })
    const [result] = await db.execute('INSERT INTO job_roles (name, description) VALUES (?, ?)', [
      name,
      cleanText(req.body.description)
    ])
    res.status(201).json({ id: result.insertId, name })
  } catch (error) {
    if (duplicateError(res, error, 'A role with this name already exists')) return
    console.error(error)
    res.status(500).json({ error: 'Failed to create job role' })
  }
})

// Update job role
router.put('/:id', requirePermission('level_management.edit'), requireSuperAdmin, async (req, res) => {
  try {
    const name = cleanText(req.body.name)
    if (!name) return res.status(400).json({ error: 'Role name is required' })
    await db.execute('UPDATE job_roles SET name = ?, description = ? WHERE id = ?', [
      name,
      cleanText(req.body.description),
      req.params.id
    ])
    res.json({ message: 'Job role updated' })
  } catch (error) {
    if (duplicateError(res, error, 'A role with this name already exists')) return
    console.error(error)
    res.status(500).json({ error: 'Failed to update job role' })
  }
})

// Delete job role (blocked while staff or tasks still use it)
router.delete('/:id', requirePermission('level_management.delete'), requireSuperAdmin, async (req, res) => {
  try {
    const [[usage]] = await db.execute(
      `SELECT
        (SELECT COUNT(*) FROM staff WHERE job_role_id = ?) AS staff_count,
        (SELECT COUNT(*) FROM tasks WHERE job_role_id = ?) AS task_count`,
      [req.params.id, req.params.id]
    )
    if (Number(usage.staff_count) > 0 || Number(usage.task_count) > 0) {
      return res.status(400).json({
        error: `This role is still used by ${usage.staff_count} staff and ${usage.task_count} task(s). Move them to another role first.`
      })
    }
    await db.execute('DELETE FROM job_roles WHERE id = ?', [req.params.id])
    res.json({ message: 'Job role deleted' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to delete job role' })
  }
})

// Add a level to a job role
router.post('/:id/levels', requirePermission('level_management.create'), requireSuperAdmin, async (req, res) => {
  try {
    const [roles] = await db.execute('SELECT id FROM job_roles WHERE id = ?', [req.params.id])
    if (roles.length === 0) return res.status(404).json({ error: 'Job role not found' })
    const parsed = parseLevelBody(req.body)
    if (parsed.error) return res.status(400).json({ error: parsed.error })
    const v = parsed.values
    const [result] = await db.execute(
      `INSERT INTO job_role_levels (job_role_id, level_number, name, audit_points, upgrade_after_value, upgrade_after_unit, description)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [req.params.id, v.level_number, v.name, v.audit_points, v.upgrade_after_value, v.upgrade_after_unit, v.description]
    )
    res.status(201).json({ id: result.insertId, job_role_id: Number(req.params.id), ...v })
  } catch (error) {
    if (duplicateError(res, error, 'This role already has that level number')) return
    console.error(error)
    res.status(500).json({ error: 'Failed to create level' })
  }
})

// Update a level
router.put('/levels/:levelId', requirePermission('level_management.edit'), requireSuperAdmin, async (req, res) => {
  try {
    const parsed = parseLevelBody(req.body)
    if (parsed.error) return res.status(400).json({ error: parsed.error })
    const v = parsed.values
    await db.execute(
      `UPDATE job_role_levels
       SET level_number = ?, name = ?, audit_points = ?, upgrade_after_value = ?, upgrade_after_unit = ?, description = ?
       WHERE id = ?`,
      [v.level_number, v.name, v.audit_points, v.upgrade_after_value, v.upgrade_after_unit, v.description, req.params.levelId]
    )
    res.json({ message: 'Level updated' })
  } catch (error) {
    if (duplicateError(res, error, 'This role already has that level number')) return
    console.error(error)
    res.status(500).json({ error: 'Failed to update level' })
  }
})

// Delete a level
router.delete('/levels/:levelId', requirePermission('level_management.delete'), requireSuperAdmin, async (req, res) => {
  try {
    await db.execute('DELETE FROM job_role_levels WHERE id = ?', [req.params.levelId])
    res.json({ message: 'Level deleted' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to delete level' })
  }
})

// Run the level upgrade now (it also runs daily on the server)
router.post('/auto-upgrade', requirePermission('level_management.edit'), requireSuperAdmin, async (req, res) => {
  try {
    const upgraded = await autoUpgradeJobRoleLevels()
    res.json({ message: `Auto-upgrade completed. ${upgraded} staff member(s) upgraded.`, upgraded })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to auto-upgrade staff levels' })
  }
})

module.exports = router
