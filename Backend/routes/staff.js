const express = require('express')
const router = express.Router()
const db = require('../config/database')
const { findInSetLevel } = require('../utils/sqlCollateLevel')
const jwt = require('jsonwebtoken')
const bcrypt = require('bcryptjs')
const { requirePermission } = require('../middleware/permissionMiddleware')
const { getBranchId } = require('../utils/categoryScope')
const { todayStr, toDateStr } = require('../utils/jobRoleLevels')

let staffExtraColumnsEnsured = false

/** Adds user_id + report date columns when missing (matches is_paid pattern elsewhere). */
async function ensureStaffExtraColumns() {
  if (staffExtraColumnsEnsured) return
  try {
    await db.execute('SELECT user_id, report_start_date, report_end_date FROM staff LIMIT 1')
  } catch (e) {
    if (e.code === 'ER_BAD_FIELD_ERROR') {
      const stmts = [
        'ALTER TABLE staff ADD COLUMN user_id INT NULL',
        'ALTER TABLE staff ADD COLUMN report_start_date DATE NULL',
        'ALTER TABLE staff ADD COLUMN report_end_date DATE NULL'
      ]
      for (const sql of stmts) {
        try {
          await db.execute(sql)
        } catch (err) {
          if (!String(err.message || '').includes('Duplicate column')) {
            console.warn('ensureStaffExtraColumns:', err.message)
          }
        }
      }
    }
  }
  staffExtraColumnsEnsured = true
}

async function getStaffRoleId() {
  const [r1] = await db.execute('SELECT id FROM roles WHERE LOWER(name) = LOWER(?) LIMIT 1', ['Staff'])
  if (r1[0]?.id) return r1[0].id
  const [r2] = await db.execute("SELECT id FROM roles WHERE LOWER(name) LIKE '%staff%' LIMIT 1")
  return r2[0]?.id ?? null
}

function usernameFromStaffEmail(displayName, email) {
  if (email && String(email).includes('@')) {
    const base = String(email).split('@')[0].replace(/[^a-zA-Z0-9._-]/g, '')
    return base || 'staff'
  }
  const n = String(displayName || 'staff')
    .toLowerCase()
    .replace(/\s+/g, '')
    .replace(/[^a-z0-9._-]/g, '')
  return n.slice(0, 80) || 'staff'
}

async function ensureUniqueUsername(base, exceptUserId) {
  let u = base
  let n = 0
  while (true) {
    const [rows] =
      exceptUserId != null
        ? await db.execute('SELECT id FROM users WHERE username = ? AND id <> ? LIMIT 1', [u, exceptUserId])
        : await db.execute('SELECT id FROM users WHERE username = ? LIMIT 1', [u])
    if (rows.length === 0) return u
    n += 1
    u = `${base}${n}`
  }
}

async function attachStaffUser(staffId, branchId, displayName, email, password) {
  const roleId = await getStaffRoleId()
  if (!roleId) {
    const err = new Error('Staff role not found; add a role named Staff in roles table')
    err.code = 'NO_STAFF_ROLE'
    throw err
  }
  const emailTrim = String(email || '').trim().toLowerCase()
  if (!emailTrim) {
    const err = new Error('Email is required for staff login')
    err.code = 'EMAIL_REQUIRED'
    throw err
  }
  if (!password || !String(password).trim()) {
    const err = new Error('Password is required for staff login')
    err.code = 'PASSWORD_REQUIRED'
    throw err
  }
  const [dup] = await db.execute('SELECT id FROM users WHERE email = ? LIMIT 1', [emailTrim])
  if (dup.length > 0) {
    const err = new Error('Email already registered')
    err.code = 'EMAIL_TAKEN'
    throw err
  }
  let username = await ensureUniqueUsername(usernameFromStaffEmail(displayName, emailTrim))
  const hashed = await bcrypt.hash(String(password).trim(), 10)
  const [ins] = await db.execute(
    'INSERT INTO users (username, email, password, role_id, branch_id) VALUES (?, ?, ?, ?, ?)',
    [username, emailTrim, hashed, roleId, branchId || null]
  )
  await db.execute('UPDATE staff SET user_id = ? WHERE id = ?', [ins.insertId, staffId])
  return ins.insertId
}

async function updateStaffLinkedUser(userId, branchId, displayName, emailRaw, password) {
  const [existingUser] = await db.execute('SELECT email FROM users WHERE id = ?', [userId])
  if (existingUser.length === 0) {
    const err = new Error('Linked login user not found')
    err.code = 'USER_MISSING'
    throw err
  }
  const oldEmail = String(existingUser[0].email || '').toLowerCase()
  const emailTrim =
    emailRaw != null && String(emailRaw).trim() !== '' ? String(emailRaw).trim().toLowerCase() : null

  if (emailTrim && emailTrim !== oldEmail) {
    const [dup] = await db.execute('SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1', [emailTrim, userId])
    if (dup.length > 0) {
      const err = new Error('Email already registered')
      err.code = 'EMAIL_TAKEN'
      throw err
    }
    const username = await ensureUniqueUsername(usernameFromStaffEmail(displayName, emailTrim), userId)
    await db.execute('UPDATE users SET email = ?, username = ? WHERE id = ?', [emailTrim, username, userId])
  }

  if (branchId !== undefined) {
    await db.execute('UPDATE users SET branch_id = ? WHERE id = ?', [branchId || null, userId])
  }

  if (password && String(password).trim()) {
    const hashed = await bcrypt.hash(String(password).trim(), 10)
    await db.execute('UPDATE users SET password = ? WHERE id = ?', [hashed, userId])
  }
}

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

async function getUserRoleName(userId) {
  const [rows] = await db.execute(
    'SELECT r.name AS role_name FROM users u LEFT JOIN roles r ON u.role_id = r.id WHERE u.id = ?',
    [userId]
  )
  return String(rows[0]?.role_name || '').toLowerCase()
}

function normalizeShopIds(raw) {
  if (raw == null) return []
  let arr = raw
  if (typeof raw === 'string') {
    try {
      arr = JSON.parse(raw)
    } catch {
      return []
    }
  }
  if (!Array.isArray(arr)) return []
  return [...new Set(arr.map((id) => parseInt(id, 10)).filter((n) => !Number.isNaN(n) && n > 0))]
}

async function loadShopIdsByStaffIds(staffIds) {
  const map = new Map()
  if (!staffIds.length) return map
  for (const id of staffIds) map.set(Number(id), [])
  const placeholders = staffIds.map(() => '?').join(',')
  const [rows] = await db.execute(
    `SELECT staff_id, shop_id FROM staff_shops WHERE staff_id IN (${placeholders})`,
    staffIds
  )
  for (const r of rows) {
    const sid = Number(r.staff_id)
    const list = map.get(sid) || []
    list.push(Number(r.shop_id))
    map.set(sid, list)
  }
  return map
}

async function safeLoadShopIdsByStaffIds(staffIds) {
  try {
    return await loadShopIdsByStaffIds(staffIds)
  } catch (e) {
    if (e.code === 'ER_NO_SUCH_TABLE') {
      console.warn('staff_shops table not found; run Backend/migrations/create_staff_shops.sql')
      return new Map()
    }
    throw e
  }
}

function enrichStaffWithShopIds(staffRows, shopMap) {
  return staffRows.map((s) => ({
    ...s,
    shop_ids: shopMap.get(Number(s.id)) || []
  }))
}

async function syncStaffShops(staffId, shopIds) {
  const ids = normalizeShopIds(shopIds)
  await db.execute('DELETE FROM staff_shops WHERE staff_id = ?', [staffId])
  for (const shopId of ids) {
    await db.execute('INSERT INTO staff_shops (staff_id, shop_id) VALUES (?, ?)', [staffId, shopId])
  }
}

// Get all staff: Super Admin (branchId null/0) sees only staff where branch_id IS NULL; branch sees staff where branch_id = their branch
router.get('/', requirePermission('staff.view'), async (req, res) => {
  try {
    await ensureStaffExtraColumns()
    await ensureIsActiveColumnExists()
    const user = getUserFromRequest(req)
    if (!user) return res.status(401).json({ error: 'Unauthorized' })
    const effectiveBranchId = getBranchId(user)
    const isBranchUser = effectiveBranchId != null && Number(effectiveBranchId) !== 0

    let query = `
      SELECT s.*, b.name AS branch_name, u.email AS user_email
      FROM staff s
      LEFT JOIN branches b ON s.branch_id = b.id
      LEFT JOIN users u ON u.id = s.user_id
      WHERE 1=1
    `
    const params = []

    if (isBranchUser) {
      query += ' AND s.branch_id = ?'
      params.push(effectiveBranchId)
    } else {
      query += ' AND s.branch_id IS NULL'
    }

    const activeOnly =
      req.query.active_only === '1' ||
      req.query.active_only === 1 ||
      String(req.query.active_only || '').toLowerCase() === 'true'
    if (activeOnly) {
      query += ' AND s.is_active = 1'
    }

    query += ' ORDER BY s.created_at DESC'
    const [staff] = await db.execute(query, params)
    const ids = staff.map((s) => s.id)
    const shopMap = await safeLoadShopIdsByStaffIds(ids)
    res.json(enrichStaffWithShopIds(staff, shopMap))
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch staff' })
  }
})

async function ensureIsActiveColumnExists() {
  try {
    await db.execute('SELECT is_active FROM staff LIMIT 1')
    return true
  } catch (testError) {
    if (testError.code === 'ER_BAD_FIELD_ERROR' && testError.message.includes('is_active')) {
      await db.execute('ALTER TABLE staff ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1')
      return true
    }
    throw testError
  }
}

function parseBooleanFlag(raw, defaultWhenMissing = 1) {
  if (raw === undefined || raw === null) return defaultWhenMissing
  return raw === true || raw === 1 || raw === '1' || String(raw).toLowerCase() === 'true' ? 1 : 0
}

async function assertStaffOwnership(req, res) {
  const user = getUserFromRequest(req)
  if (!user) {
    res.status(401).json({ error: 'Unauthorized' })
    return null
  }
  const [rows] = await db.execute('SELECT id, branch_id FROM staff WHERE id = ?', [req.params.id])
  if (rows.length === 0) {
    res.status(404).json({ error: 'Staff member not found' })
    return null
  }
  const staffRow = rows[0]
  const effectiveBranchId = getBranchId(user)
  const superAdmin = effectiveBranchId == null || Number(effectiveBranchId) === 0
  if (superAdmin && staffRow.branch_id != null) {
    res.status(403).json({ error: 'Superadmin can only manage Superadmin-created staff' })
    return null
  }
  if (!superAdmin && staffRow.branch_id !== effectiveBranchId) {
    res.status(403).json({ error: 'You can only manage staff belonging to your branch' })
    return null
  }
  return { user, staffRow, superAdmin, effectiveBranchId }
}

// Helper function to ensure is_paid column exists
async function ensureIsPaidColumnExists() {
  try {
    // First, try a simple test query to see if column exists
    try {
      await db.execute('SELECT is_paid FROM staff LIMIT 1')
      // If this succeeds, column exists
      return true
    } catch (testError) {
      // If column doesn't exist, we'll get ER_BAD_FIELD_ERROR
      if (testError.code === 'ER_BAD_FIELD_ERROR' && testError.message.includes('is_paid')) {
        console.log('⚠️ is_paid column not found. Adding it to staff table...')
        try {
          await db.execute('ALTER TABLE staff ADD COLUMN is_paid TINYINT(1) NOT NULL DEFAULT 0')
          console.log('✅ is_paid column added successfully')
          return true
        } catch (addError) {
          // If column already exists (race condition), that's fine
          if (addError.message && addError.message.includes('Duplicate column name')) {
            console.log('✅ Column already exists (race condition)')
            return true
          }
          throw addError
        }
      } else {
        // Some other error, re-throw it
        throw testError
      }
    }
  } catch (err) {
    console.error('Error in ensureIsPaidColumnExists:', err)
    // Re-throw so caller can handle it
    throw err
  }
}

// Helper to normalize role name for comparison
function normalizeRoleName(roleName) {
  if (!roleName) return ''
  return String(roleName)
    .toLowerCase()
    .trim()
    .replace(/[_-]+/g, ' ')
    .replace(/\s+/g, ' ')
}

// Helper to check if user is super admin
function isSuperAdmin(user, roleName) {
  // Check role from JWT token first (faster)
  const tokenRole = normalizeRoleName(user?.role || '')
  if (tokenRole === 'super admin' || tokenRole === 'superadmin') {
    return true
  }
  // Check role from database
  const dbRole = normalizeRoleName(roleName || '')
  return dbRole === 'super admin' || dbRole === 'superadmin'
}

// Update "paid" status (superadmin only)
// IMPORTANT: This route must come BEFORE router.put('/:id', ...) to ensure correct matching
router.put('/:id/paid', async (req, res) => {
  console.log(`\n🔵 ===== PAID STATUS UPDATE ROUTE HIT =====`)
  console.log(`   Method: ${req.method}`)
  console.log(`   Path: ${req.path}`)
  console.log(`   Original URL: ${req.originalUrl}`)
  console.log(`   Staff ID: ${req.params.id}`)
  console.log(`   Request body:`, JSON.stringify(req.body, null, 2))
  console.log(`   Request headers authorization:`, req.headers.authorization ? 'Present' : 'Missing')
  console.log(`   Timestamp: ${new Date().toISOString()}`)
  
  // Wrap in try-catch to ensure all errors are caught
  try {
    
    const user = getUserFromRequest(req)
    if (!user) {
      console.log('   ❌ Unauthorized - no user found')
      return res.status(401).json({ error: 'Unauthorized. Please log in again.' })
    }
    
    console.log(`   User from JWT: ID=${user.id}, Role=${user.role || 'N/A'}`)
    
    // Try to get role from database, but don't fail if it errors
    let roleName = ''
    try {
      roleName = await getUserRoleName(user.id)
    } catch (roleError) {
      console.warn('   ⚠️ Could not fetch role from database, using JWT role:', roleError.message)
      roleName = user.role || ''
    }
    
    console.log(`   User ID: ${user.id}, Role from DB: ${roleName}, Role from JWT: ${user.role || 'N/A'}`)
    
    // Check if user is super admin (using both JWT and DB role)
    if (!isSuperAdmin(user, roleName)) {
      console.log(`   ❌ Forbidden - not super admin (normalized role: "${normalizeRoleName(roleName || user.role)}")`)
      return res.status(403).json({ error: 'Only Super Admin can change paid status' })
    }

    // Ensure column exists - try simple approach first
    try {
      // Try a simple SELECT to test if column exists
      await db.execute('SELECT is_paid FROM staff LIMIT 0')
      console.log('   ✅ is_paid column exists')
    } catch (testError) {
      // If column doesn't exist, add it
      if (testError.code === 'ER_BAD_FIELD_ERROR' && testError.message && testError.message.includes('is_paid')) {
        console.log('   🔧 Column missing, adding it now...')
        try {
          await db.execute('ALTER TABLE staff ADD COLUMN is_paid TINYINT(1) NOT NULL DEFAULT 0')
          console.log('   ✅ is_paid column added successfully')
        } catch (addError) {
          // If column already exists (race condition), that's fine
          if (addError.message && addError.message.includes('Duplicate column name')) {
            console.log('   ✅ Column already exists (race condition)')
          } else {
            console.error('   ❌ Failed to add column:', addError)
            throw addError
          }
        }
      } else {
        // Some other error, log it but continue
        console.warn('   ⚠️ Unexpected error checking column:', testError.message)
      }
    }

    const raw = req.body?.is_paid
    const isPaid =
      raw === true || raw === 1 || raw === '1' || String(raw).toLowerCase() === 'true'
        ? 1
        : 0
    
    console.log(`   Parsed is_paid value: ${isPaid} (from raw: ${raw})`)

    // Check if staff member exists
    const [staffCheck] = await db.execute('SELECT id FROM staff WHERE id = ?', [req.params.id])
    if (staffCheck.length === 0) {
      console.log(`   ❌ Staff member ${req.params.id} not found`)
      return res.status(404).json({ error: 'Staff member not found' })
    }

    // Update the paid status in database
    console.log(`   💾 Updating database...`)
    console.log(`   SQL: UPDATE staff SET is_paid = ${isPaid} WHERE id = ${req.params.id}`)
    
    try {
      const [result] = await db.execute('UPDATE staff SET is_paid = ? WHERE id = ?', [isPaid, req.params.id])
      console.log(`   ✅ Update query executed. Affected rows: ${result.affectedRows}`)
      
      if (result.affectedRows === 0) {
        console.warn('   ⚠️ No rows affected - staff member might not exist or value unchanged')
      }
    } catch (updateError) {
      console.error('   ❌ Database update error:', updateError)
      console.error('   Error code:', updateError.code)
      console.error('   Error message:', updateError.message)
      console.error('   Error SQL state:', updateError.sqlState)
      console.error('   Error SQL message:', updateError.sqlMessage)
      
      // If column doesn't exist, try to add it and retry
      if (updateError.code === 'ER_BAD_FIELD_ERROR' && updateError.message && updateError.message.includes('is_paid')) {
        console.log('   🔧 Column missing, attempting to add...')
        try {
          await db.execute('ALTER TABLE staff ADD COLUMN is_paid TINYINT(1) NOT NULL DEFAULT 0')
          console.log('   ✅ Column added, retrying update...')
          await db.execute('UPDATE staff SET is_paid = ? WHERE id = ?', [isPaid, req.params.id])
          console.log('   ✅ Column added and update successful')
        } catch (retryError) {
          console.error('   ❌ Retry failed:', retryError)
          throw retryError
        }
      } else {
        // Re-throw the error to be caught by outer catch
        throw updateError
      }
    }
    
    // Verify the update was successful
    const [updated] = await db.execute('SELECT is_paid FROM staff WHERE id = ?', [req.params.id])
    const savedValue = updated[0]?.is_paid || 0
    
    console.log(`   ✅ Paid status updated successfully!`)
    console.log(`   Saved value in DB: ${savedValue} (${savedValue === 1 ? 'Paid' : 'Unpaid'})`)
    
    res.json({ 
      message: 'Paid status updated successfully', 
      id: Number(req.params.id), 
      is_paid: savedValue,
      status: savedValue === 1 ? 'paid' : 'unpaid'
    })
  } catch (error) {
    console.error('❌ Error updating paid status:', error)
    console.error('Error stack:', error.stack)
    console.error('Error code:', error.code)
    console.error('Error message:', error.message)
    console.error('Error SQL state:', error.sqlState)
    console.error('Error SQL message:', error.sqlMessage)
    
    // Check if error is due to missing column
    if (error.code === 'ER_BAD_FIELD_ERROR' && error.message.includes('is_paid')) {
      // Try to add the column automatically
      try {
        console.log('   🔧 Attempting to add is_paid column automatically...')
        await db.execute('ALTER TABLE staff ADD COLUMN is_paid TINYINT(1) NOT NULL DEFAULT 0')
        console.log('   ✅ Column added successfully, retrying update...')
        
        // Retry the update
        const raw = req.body?.is_paid
        const isPaid = raw === true || raw === 1 || raw === '1' || String(raw).toLowerCase() === 'true' ? 1 : 0
        await db.execute('UPDATE staff SET is_paid = ? WHERE id = ?', [isPaid, req.params.id])
        
        const [updated] = await db.execute('SELECT is_paid FROM staff WHERE id = ?', [req.params.id])
        const savedValue = updated[0]?.is_paid || 0
        
        return res.json({ 
          message: 'Paid status updated successfully (column was added automatically)', 
          id: Number(req.params.id), 
          is_paid: savedValue,
          status: savedValue === 1 ? 'paid' : 'unpaid'
        })
      } catch (addError) {
        return res.status(500).json({ 
          error: 'Database column missing and could not be added automatically. Please run: ALTER TABLE staff ADD COLUMN is_paid TINYINT(1) NOT NULL DEFAULT 0',
          details: addError.message,
          sql: 'ALTER TABLE staff ADD COLUMN is_paid TINYINT(1) NOT NULL DEFAULT 0',
          originalError: error.message
        })
      }
    }
    
    // Check if it's a database connection error
    if (error.code === 'ECONNREFUSED' || error.code === 'PROTOCOL_CONNECTION_LOST') {
      return res.status(500).json({ 
        error: 'Database connection failed. Please check your database configuration.',
        details: error.message,
        code: error.code
      })
    }
    
    // More detailed error response - always include details for debugging
    const errorResponse = { 
      error: 'Failed to update paid status',
      message: error.message || 'Unknown error',
      code: error.code || 'UNKNOWN',
      details: error.message || 'No additional details available'
    }
    
    // Add SQL-specific details if available
    if (error.sqlState) errorResponse.sqlState = error.sqlState
    if (error.sqlMessage) errorResponse.sqlMessage = error.sqlMessage
    if (error.errno) errorResponse.errno = error.errno
    
    // In development, include stack trace
    if (process.env.NODE_ENV === 'development' || process.env.NODE_ENV !== 'production') {
      errorResponse.stack = error.stack
      errorResponse.fullError = error.toString()
    }
    
    console.error('   📤 Sending error response:', JSON.stringify(errorResponse, null, 2))
    
    // Ensure response hasn't been sent already
    if (!res.headersSent) {
      res.status(500).json(errorResponse)
    } else {
      console.error('   ⚠️ Response already sent, cannot send error response')
    }
  }
})

// Update active status (super admin + branch users with staff.edit)
router.put('/:id/active', requirePermission('staff.edit'), async (req, res) => {
  try {
    await ensureIsActiveColumnExists()
    const ownership = await assertStaffOwnership(req, res)
    if (!ownership) return

    const isActive = parseBooleanFlag(req.body?.is_active, 1)
    await db.execute('UPDATE staff SET is_active = ? WHERE id = ?', [isActive, req.params.id])

    const [updated] = await db.execute('SELECT is_active FROM staff WHERE id = ?', [req.params.id])
    const savedValue = Number(updated[0]?.is_active ?? isActive) === 1 ? 1 : 0

    res.json({
      message: savedValue === 1 ? 'Staff member activated successfully' : 'Staff member deactivated successfully',
      id: Number(req.params.id),
      is_active: savedValue,
      status: savedValue === 1 ? 'active' : 'inactive'
    })
  } catch (error) {
    console.error('Error updating active status:', error)
    res.status(500).json({ error: 'Failed to update active status' })
  }
})

// Get single staff member (visibility: Super Admin only branch_id NULL; branch only own)
router.get('/:id', requirePermission('staff.view'), async (req, res) => {
  try {
    await ensureStaffExtraColumns()
    const user = getUserFromRequest(req)
    if (!user) return res.status(401).json({ error: 'Unauthorized' })
    const [staff] = await db.execute(
      `SELECT s.*, u.email AS user_email
       FROM staff s
       LEFT JOIN users u ON u.id = s.user_id
       WHERE s.id = ?`,
      [req.params.id]
    )
    if (staff.length === 0) return res.status(404).json({ error: 'Staff member not found' })
    const row = staff[0]
    const effectiveBranchId = getBranchId(user)
    const isSuperAdmin = effectiveBranchId == null || Number(effectiveBranchId) === 0
    if (isSuperAdmin && row.branch_id != null) return res.status(403).json({ error: 'Forbidden' })
    if (!isSuperAdmin && row.branch_id !== effectiveBranchId) return res.status(403).json({ error: 'Forbidden' })
    const shopMap = await safeLoadShopIdsByStaffIds([row.id])
    res.json(enrichStaffWithShopIds([row], shopMap)[0])
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to fetch staff member' })
  }
})

// Create staff member (assign initial level and auto-assign audits for current month)
router.post('/', requirePermission('staff.create'), async (req, res) => {
  try {
    await ensureStaffExtraColumns()
    const user = getUserFromRequest(req)
    if (!user) return res.status(401).json({ error: 'Unauthorized' })
    const {
      name,
      designation,
      phone,
      address,
      branch_id,
      joiningDate: joiningDateBody,
      joining_date,
      currentLevel: currentLevelBody,
      current_level,
      email,
      password,
      report_start_date,
      report_end_date,
      job_role_id
    } = req.body

    if (!name || String(name).trim() === '') {
      return res.status(400).json({ error: 'Staff name is required' })
    }

    const joiningDateRaw = joiningDateBody ?? joining_date
    const joiningDateTrimmed = joiningDateRaw != null ? String(joiningDateRaw).trim() : ''
    if (!joiningDateTrimmed) {
      return res.status(400).json({ error: 'Joining date is required' })
    }

    const level = Math.max(1, parseInt(currentLevelBody ?? current_level ?? 1, 10) || 1)
    const jobRoleId = job_role_id ? parseInt(job_role_id, 10) || null : null
    const userBranchId = getBranchId(user)
    const isSuperAdmin = userBranchId == null || Number(userBranchId) === 0
    const effectiveBranchId = isSuperAdmin ? null : (userBranchId ?? branch_id ?? null)

    // Insert staff
    const [result] = await db.execute(
      'INSERT INTO staff (name, designation, phone, address, branch_id, joining_date, current_level, job_role_id, level_since) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [String(name).trim(), designation || null, phone || null, address || null, effectiveBranchId || null, joiningDateTrimmed, level, jobRoleId, toDateStr(joiningDateTrimmed) || todayStr()]
    )
    const staffId = result.insertId

    try {
      await db.execute(
        'UPDATE staff SET report_start_date = ?, report_end_date = ? WHERE id = ?',
        [report_start_date || null, report_end_date || null, staffId]
      )
    } catch (repErr) {
      console.warn('Staff create: report dates not saved:', repErr.message)
    }

    if (email && String(email).trim() && password && String(password).trim()) {
      try {
        await attachStaffUser(staffId, effectiveBranchId, String(name).trim(), email, password)
      } catch (linkErr) {
        await db.execute('DELETE FROM staff WHERE id = ?', [staffId])
        if (linkErr.code === 'EMAIL_TAKEN') {
          return res.status(400).json({ error: 'Email already registered' })
        }
        if (linkErr.code === 'NO_STAFF_ROLE') {
          return res.status(500).json({ error: linkErr.message })
        }
        throw linkErr
      }
    }

    // Auto-assign audits for this month (best-effort; do not fail staff creation if this fails)
    const monthStr = `${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}`
    try {
      await db.execute(
        `INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points, created_at)
         SELECT ?, t.category_id, t.subcategory_id, t.id, 'pending', 0, NOW()
         FROM tasks t
         WHERE ${findInSetLevel('CAST(? AS CHAR)', 't.level')} > 0
           AND (t.job_role_id IS NULL OR t.job_role_id <=> ?)
           AND NOT EXISTS (
             SELECT 1 FROM audits a
             WHERE a.staff_id = ? AND a.task_id = t.id
             AND DATE_FORMAT(a.created_at, '%Y-%m') = ?
           )`,
        [staffId, level, jobRoleId, staffId, monthStr]
      )
    } catch (auditErr) {
      console.error('Staff create: audit auto-assign failed (staff was created):', auditErr.message)
    }

    if (req.body.shop_ids !== undefined) {
      try {
        await syncStaffShops(staffId, req.body.shop_ids)
      } catch (shopErr) {
        console.error('Staff create: shop assignment failed:', shopErr.message)
      }
    }

    res.status(201).json({ id: staffId, name: String(name).trim(), designation, phone, address, branch_id: effectiveBranchId, joining_date: joiningDateTrimmed, current_level: level, job_role_id: jobRoleId })
  } catch (error) {
    console.error('Staff create error:', error)
    const message = error.code === 'ER_NO_REFERENCED_ROW_2' || error.code === 'ER_NO_REFERENCED_ROW'
      ? 'Invalid branch or data reference.'
      : (error.message || 'Failed to create staff member')
    res.status(500).json({ error: message })
  }
})

// Update staff member (ownership: Super Admin only branch_id NULL; branch only own)
router.put('/:id', requirePermission('staff.edit'), async (req, res) => {
  try {
    await ensureStaffExtraColumns()
    const user = getUserFromRequest(req)
    if (!user) return res.status(401).json({ error: 'Unauthorized' })
    const [rows] = await db.execute('SELECT id, branch_id, user_id, job_role_id, current_level FROM staff WHERE id = ?', [req.params.id])
    if (rows.length === 0) return res.status(404).json({ error: 'Staff member not found' })
    const staffRow = rows[0]
    const effectiveBranchId = getBranchId(user)
    const isSuperAdmin = effectiveBranchId == null || Number(effectiveBranchId) === 0
    if (isSuperAdmin && staffRow.branch_id != null) return res.status(403).json({ error: 'Superadmin can only edit Superadmin-created staff' })
    if (!isSuperAdmin && staffRow.branch_id !== effectiveBranchId) return res.status(403).json({ error: 'You can only edit staff belonging to your branch' })
    const {
      name,
      designation,
      phone,
      address,
      branch_id,
      joiningDate: joiningDateBody,
      joining_date,
      currentLevel: currentLevelBody,
      current_level,
      shop_ids,
      email,
      password,
      report_start_date,
      report_end_date,
      job_role_id
    } = req.body
    const joiningDateRaw = joiningDateBody ?? joining_date
    const joiningDateTrimmed = joiningDateRaw != null ? String(joiningDateRaw).trim() : ''
    if (!joiningDateTrimmed) {
      return res.status(400).json({ error: 'Joining date is required' })
    }
    const newBranchId = isSuperAdmin ? staffRow.branch_id : (effectiveBranchId ?? branch_id ?? staffRow.branch_id)
    const newLevel = Math.max(1, parseInt(currentLevelBody ?? current_level ?? 1, 10) || 1)
    const newJobRoleId = job_role_id !== undefined ? (parseInt(job_role_id, 10) || null) : staffRow.job_role_id
    await db.execute(
      'UPDATE staff SET name = ?, designation = ?, phone = ?, address = ?, branch_id = ?, joining_date = ?, current_level = ?, report_start_date = ?, report_end_date = ? WHERE id = ?',
      [
        name,
        designation,
        phone,
        address || null,
        newBranchId || null,
        joiningDateTrimmed,
        newLevel,
        report_start_date || null,
        report_end_date || null,
        req.params.id
      ]
    )
    // Role or level changed by hand: time in the new level starts today
    if (Number(newJobRoleId || 0) !== Number(staffRow.job_role_id || 0) || newLevel !== Number(staffRow.current_level)) {
      await db.execute('UPDATE staff SET job_role_id = ?, level_since = ? WHERE id = ?', [newJobRoleId, todayStr(), req.params.id])
    }

    let staffUserId = staffRow.user_id ? Number(staffRow.user_id) : null
    if (staffUserId) {
      // Linked login was deleted (e.g. from the Users page): drop the stale link so a new login can be created
      const [linkedUser] = await db.execute('SELECT id FROM users WHERE id = ?', [staffUserId])
      if (linkedUser.length === 0) {
        await db.execute('UPDATE staff SET user_id = NULL WHERE id = ?', [req.params.id])
        staffUserId = null
      }
    }
    const displayName = name != null ? String(name).trim() : ''

    try {
      if (staffUserId) {
        await updateStaffLinkedUser(staffUserId, newBranchId, displayName, email, password)
      } else if (email && String(email).trim() && password && String(password).trim()) {
        await attachStaffUser(Number(req.params.id), newBranchId, displayName, email, password)
      }
    } catch (linkErr) {
      if (linkErr.code === 'EMAIL_TAKEN') {
        return res.status(400).json({ error: 'Email already registered' })
      }
      if (linkErr.code === 'NO_STAFF_ROLE') {
        return res.status(500).json({ error: linkErr.message })
      }
      console.error('Staff update: login sync failed:', linkErr)
      return res.status(500).json({ error: linkErr.message || 'Failed to update staff login' })
    }

    if (shop_ids !== undefined) {
      try {
        await syncStaffShops(req.params.id, shop_ids)
      } catch (shopErr) {
        console.error('Staff update: shop assignment failed:', shopErr.message)
      }
    }
    res.json({ message: 'Staff member updated successfully' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to update staff member' })
  }
})

// Delete staff member (ownership check)
router.delete('/:id', requirePermission('staff.delete'), async (req, res) => {
  try {
    const user = getUserFromRequest(req)
    if (!user) return res.status(401).json({ error: 'Unauthorized' })
    const [rows] = await db.execute('SELECT id, branch_id FROM staff WHERE id = ?', [req.params.id])
    if (rows.length === 0) return res.status(404).json({ error: 'Staff member not found' })
    const staffRow = rows[0]
    const effectiveBranchId = getBranchId(user)
    const isSuperAdmin = effectiveBranchId == null || Number(effectiveBranchId) === 0
    if (isSuperAdmin && staffRow.branch_id != null) return res.status(403).json({ error: 'Superadmin can only delete Superadmin-created staff' })
    if (!isSuperAdmin && staffRow.branch_id !== effectiveBranchId) return res.status(403).json({ error: 'You can only delete staff belonging to your branch' })
    await db.execute('DELETE FROM staff WHERE id = ?', [req.params.id])
    res.json({ message: 'Staff member deleted successfully' })
  } catch (error) {
    console.error(error)
    res.status(500).json({ error: 'Failed to delete staff member' })
  }
})

module.exports = router

