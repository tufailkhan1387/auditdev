const express = require('express')
const cors = require('cors')
const dotenv = require('dotenv')
const cookieParser = require('cookie-parser')
const path = require('path')
const expressLayouts = require('express-ejs-layouts')
const db = require('./config/database')
const { autoUpgradeJobRoleLevels } = require('./utils/jobRoleLevels')

dotenv.config()

const app = express()
const PORT = Number(process.env.PORT) || 5000

// View engine for server-rendered auth pages (EJS)
app.set('views', path.join(__dirname, 'views'))
app.set('view engine', 'ejs')
app.use(expressLayouts)
// Default layout for authenticated pages
app.set('layout', 'layouts/main')

// Middleware - CORS: allow frontend origins (dev: 3000, 3001, 5173; prod: configure via env)
const corsOptions = {
  origin: [
    'http://localhost:3000',
    'http://localhost:3001',
    'http://localhost:5173',
    'http://127.0.0.1:3000',
    'http://127.0.0.1:3001',
    'http://127.0.0.1:5173'
  ],
  credentials: true,
  optionsSuccessStatus: 200
}
app.use(cors(corsOptions))
app.use(express.json())
app.use(express.urlencoded({ extended: true }))
app.use(cookieParser())
app.use('/uploads', express.static(path.join(__dirname, 'uploads')))

// Routes
app.use('/api/auth', require('./routes/auth'))
app.use('/api/categories', require('./routes/categories'))
app.use('/api/shops', require('./routes/shops'))
app.use('/api/subcategories', require('./routes/subcategories'))
app.use('/api/staff', require('./routes/staff'))
app.use('/api/tasks', require('./routes/tasks'))
app.use('/api/audits', require('./routes/audits'))
app.use('/api/users', require('./routes/users'))
app.use('/api/branches', require('./routes/branches'))
app.use('/api/dashboard', require('./routes/dashboard'))
app.use('/api/level-management', require('./routes/levelManagement'))
app.use('/api/job-roles', require('./routes/jobRoles'))
app.use('/api/reports', require('./routes/reports'))
// External integrations (other projects) — signup sync
app.use('/api/external', require('./routes/external'))
// Web auth pages (SSR) with layouts
app.use('/', require('./routes/webAuth'))
app.use('/', require('./routes/authRoutes'))
app.use('/', require('./routes/profileRoutes'))
app.use('/', require('./routes/branchRoutes'))

// Health check
app.get('/api/health', (req, res) => {
  res.json({ status: 'OK', message: 'Employee Audit System API is running' })
})

// Error handling middleware
app.use((err, req, res, next) => {
  console.error('🔴 Global error handler caught:', err)
  console.error('Error stack:', err.stack)
  console.error('Request path:', req.path)
  console.error('Request method:', req.method)

  // Don't send response if headers already sent
  if (res.headersSent) {
    return next(err)
  }

  res.status(500).json({
    error: 'Something went wrong!',
    message: err.message,
    path: req.path,
    method: req.method
  })
})

// Utility helpers for startup sync
async function getRoleIdByName(roleName) {
  const [rows] = await db.execute('SELECT id FROM roles WHERE LOWER(name) = LOWER(?) LIMIT 1', [roleName])
  return rows[0]?.id ?? null
}

async function ensureSuperAdminHasDefaultBranch() {
  // Ensure Super Admin has a default branch assigned (first branch or create default)
  try {
    const superAdminRoleId = await getRoleIdByName('Super Admin')
    if (!superAdminRoleId) return

    // Get first branch or create a default one
    const [branches] = await db.execute('SELECT id FROM branches ORDER BY id ASC LIMIT 1')
    let defaultBranchId = null

    if (branches.length > 0) {
      defaultBranchId = branches[0].id
    } else {
      // Create a default branch if none exists
      const [branchResult] = await db.execute(
        'INSERT INTO branches (name, address, phone, email) VALUES (?, ?, ?, ?)',
        ['Main Branch', 'Default Address', '', 'main@example.com']
      )
      defaultBranchId = branchResult.insertId
    }

    // Update Super Admin users to have the default branch if they don't have one
    await db.execute(
      'UPDATE users SET branch_id = ? WHERE role_id = ? AND (branch_id IS NULL OR branch_id = 0)',
      [defaultBranchId, superAdminRoleId]
    )
  } catch (error) {
    console.error('Warning: Failed to set default branch for Super Admin:', error.message)
  }
}

async function ensureBranchUsersSynced() {
  // Ensure each branch with an email has a corresponding user record
  // so branch users can log in with the credentials set during creation.
  // Idempotent: safe to run on every startup.
  let branchRoleId = await getRoleIdByName('Branch Manager')
  if (!branchRoleId) {
    // Fallback to any role containing 'branch'
    const [roleRows] = await db.execute("SELECT id FROM roles WHERE LOWER(name) LIKE '%branch%' LIMIT 1")
    branchRoleId = roleRows[0]?.id ?? null
  }
  if (!branchRoleId) {
    // As a last resort, create a minimal Branch Manager role
    const [ins] = await db.execute('INSERT INTO roles (name, permissions) VALUES (?, ?)', [
      'Branch Manager',
      JSON.stringify({
        'dashboard.view': true,
        'staff.manage': true,
        'tasks.manage': true,
        'auditing.manage': true
      })
    ])
    branchRoleId = ins.insertId
  }
  const [branches] = await db.execute(
    'SELECT id, name, email, password_hash FROM branches WHERE email IS NOT NULL AND email <> ""'
  )
  for (const b of branches) {
    const username =
      (b.email && String(b.email).split('@')[0]) ||
      String(b.name || 'branch').toLowerCase().replace(/\s+/g, '')
    const [users] = await db.execute('SELECT id FROM users WHERE email = ? LIMIT 1', [b.email])
    if (users.length > 0) {
      const uid = users[0].id
      if (b.password_hash) {
        await db.execute(
          'UPDATE users SET role_id = ?, branch_id = ?, password = ? WHERE id = ?',
          [branchRoleId, b.id, b.password_hash, uid]
        )
      } else {
        await db.execute('UPDATE users SET role_id = ?, branch_id = ? WHERE id = ?', [
          branchRoleId,
          b.id,
          uid
        ])
      }
      await db.execute('UPDATE branches SET owner_user_id = ? WHERE id = ?', [uid, b.id])
    } else {
      // If no user exists yet, create one. If no password set on branch yet, generate a random one.
      const fallbackHash = b.password_hash || (await require('bcryptjs').hash(String(Date.now()), 10))
      const [uRes] = await db.execute(
        'INSERT INTO users (username, email, password, role_id, branch_id) VALUES (?, ?, ?, ?, ?)',
        [username, b.email, fallbackHash, branchRoleId, b.id]
      )
      await db.execute('UPDATE branches SET owner_user_id = ? WHERE id = ?', [uRes.insertId, b.id])
    }
  }
}

async function autoUpgradeStaffLevels() {
  // Auto-upgrade rule: each job role level sets how long staff stay in it before the next level
  try {
    const changed = await autoUpgradeJobRoleLevels()
    if (changed > 0) {
      console.log(`✅ Auto-upgrade applied: ${changed} staff member(s) updated`)
    } else {
      console.log('ℹ️ Auto-upgrade check complete: no level changes')
    }
  } catch (error) {
    console.error('Warning: Auto-upgrade failed:', error.message)
  }
}

// Start server (try PORT; if in use, try next port up to 5010)
function startServer(port) {
  const server = app.listen(port, async () => {
    console.log(`Server is running on port ${port}`)
    if (port !== PORT) {
      console.log(`(Port ${PORT} was in use. Using port ${port}. Set frontend API base to http://localhost:${port} if needed.)`)
    }
    try {
      await db.execute('SELECT 1')
      console.log('✅ Database connected successfully')
      await ensureBranchUsersSynced().catch((e) => {
        console.error('Warning: Branch user sync failed at startup:', e.message)
      })
      await ensureSuperAdminHasDefaultBranch().catch((e) => {
        console.error('Warning: Super Admin default branch setup failed:', e.message)
      })
      await autoUpgradeStaffLevels()
      setInterval(() => {
        autoUpgradeStaffLevels()
      }, 24 * 60 * 60 * 1000)
    } catch (err) {
      console.error('❌ Database connection failed:', err.message)
      console.error('Please check your database configuration in .env file')
    }
  })
  server.on('error', (err) => {
    const nextPort = Number(port) + 1
    if (err.code === 'EADDRINUSE' && nextPort <= 5010) {
      console.warn(`Port ${port} is in use, trying port ${nextPort}...`)
      startServer(nextPort)
    } else {
      console.error('Failed to start server:', err.message)
      process.exit(1)
    }
  })
}
startServer(PORT)

