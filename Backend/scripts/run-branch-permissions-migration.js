/**
 * Run Branch Manager categories/subcategories permissions migration.
 * Usage: node scripts/run-branch-permissions-migration.js
 */
const db = require('../config/database')

const PERMISSIONS = [
  'dashboard.view',
  'staff.manage',
  'tasks.manage',
  'auditing.manage',
  'level_management.view',
  'level_management.edit',
  'categories.view',
  'categories.create',
  'categories.edit',
  'categories.delete',
  'subcategories.view',
  'subcategories.create',
  'subcategories.edit',
  'subcategories.delete'
]

async function run() {
  try {
    await db.execute('SELECT 1')
    console.log('Database connection OK')
    const [result] = await db.execute(
      `UPDATE roles SET permissions = ? WHERE LOWER(TRIM(name)) = 'branch manager'`,
      [JSON.stringify(PERMISSIONS)]
    )
    console.log('Branch Manager permissions updated. Rows affected:', result.affectedRows)
    if (result.affectedRows === 0) {
      console.log('(No role named "Branch Manager" found - if you use a different name, update the migration.)')
    }
    process.exit(0)
  } catch (err) {
    console.error('Migration failed:', err.message)
    process.exit(1)
  }
}

run()
