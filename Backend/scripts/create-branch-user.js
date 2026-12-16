const bcrypt = require('bcryptjs')
const db = require('../config/database')

function parseArgs(argv) {
  const args = {}
  for (let i = 2; i < argv.length; i++) {
    const part = argv[i]
    if (part.startsWith('--')) {
      const [key, ...rest] = part.slice(2).split('=')
      const value = rest.length ? rest.join('=') : argv[i + 1]
      if (!rest.length) i++
      args[key] = value
    }
  }
  return args
}

async function ensureRole(roleName) {
  const [rows] = await db.execute('SELECT id, name FROM roles WHERE LOWER(name) = LOWER(?)', [roleName])
  if (rows.length > 0) return rows[0].id
  // Default permissions for Branch Manager if creating implicitly
  const defaultPermissions = roleName.toLowerCase() === 'branch manager'
    ? { 'dashboard.view': true, 'staff.manage': true, 'tasks.manage': true, 'auditing.manage': true }
    : { 'dashboard.view': true }
  const [result] = await db.execute(
    'INSERT INTO roles (name, permissions) VALUES (?, ?)',
    [roleName, JSON.stringify(defaultPermissions)]
  )
  return result.insertId
}

async function resolveBranch(branchArg, branchEmail) {
  if (!branchArg) return null
  // If numeric, treat as ID
  if (/^\\d+$/.test(branchArg)) {
    const [byId] = await db.execute('SELECT id FROM branches WHERE id = ?', [Number(branchArg)])
    if (byId.length === 0) throw new Error(`Branch with id ${branchArg} not found`)
    return Number(branchArg)
  }
  // Otherwise treat as name
  const [byName] = await db.execute('SELECT id FROM branches WHERE name = ?', [branchArg])
  if (byName.length > 0) return byName[0].id
  // Create branch if not found and we have a name
  const [result] = await db.execute(
    'INSERT INTO branches (name, email) VALUES (?, ?)',
    [branchArg, branchEmail || null]
  )
  return result.insertId
}

async function upsertUser({ username, email, password, roleId, branchId }) {
  if (!username || !email || !password) {
    throw new Error('Missing required fields: username, email, password')
  }
  const [existing] = await db.execute(
    'SELECT id FROM users WHERE email = ? OR username = ? LIMIT 1',
    [email, username]
  )
  const hashed = await bcrypt.hash(password, 10)
  if (existing.length > 0) {
    const userId = existing[0].id
    await db.execute(
      'UPDATE users SET username = ?, email = ?, password = ?, role_id = ?, branch_id = ? WHERE id = ?',
      [username, email, hashed, roleId || null, branchId || null, userId]
    )
    return { id: userId, updated: true }
  } else {
    const [result] = await db.execute(
      'INSERT INTO users (username, email, password, role_id, branch_id) VALUES (?, ?, ?, ?, ?)',
      [username, email, hashed, roleId || null, branchId || null]
    )
    return { id: result.insertId, created: true }
  }
}

async function main() {
  try {
    const args = parseArgs(process.argv)
    const username = args.username || args.u
    const email = args.email || args.e
    const password = args.password || args.p
    const branchArg = args.branch || args.b // id or name
    const branchEmail = args.branchEmail || args.be
    const roleName = args.role || args.r || 'Branch Manager'

    if (!username || !email || !password) {
      console.error('Usage: node scripts/create-branch-user.js --username <u> --email <e> --password <p> [--branch <id|name>] [--role \"Branch Manager\"] [--branchEmail <email>]')
      process.exit(1)
    }

    const roleId = await ensureRole(roleName)
    const branchId = await resolveBranch(branchArg, branchEmail)
    const result = await upsertUser({ username, email, password, roleId, branchId })

    console.log('✅ Branch user ready:')
    console.log(JSON.stringify({
      id: result.id,
      username,
      email,
      roleId,
      branchId,
      roleName
    }, null, 2))
    console.log('\nLogin via POST /api/auth/login with:')
    console.log(JSON.stringify({ email, password }, null, 2))
  } catch (err) {
    console.error('❌ Failed to create/update branch user:', err.message)
    process.exit(1)
  } finally {
    try { await db.end?.() } catch {}
  }
}

main()

