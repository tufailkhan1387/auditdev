const db = require('../config/database')
const readline = require('readline')

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
})

function question(query) {
  return new Promise(resolve => rl.question(query, resolve))
}

async function clearDatabase() {
  console.log('\n========================================')
  console.log('Database Clear Script')
  console.log('========================================\n')
  console.log('WARNING: This will DELETE all data except:')
  console.log('  - Categories')
  console.log('  - Subcategories')
  console.log('  - Super Admin user\n')
  console.log('Make sure you have a BACKUP before proceeding!\n')

  const confirm = await question('Are you sure you want to continue? (yes/no): ')
  if (confirm.toLowerCase() !== 'yes') {
    console.log('Operation cancelled.')
    rl.close()
    process.exit(0)
  }

  const preview = await question('\nDo you want to preview first? (yes/no) [yes]: ')
  const showPreview = preview.toLowerCase() !== 'no'

  try {
    // Test database connection
    await db.execute('SELECT 1')
    console.log('✅ Database connection successful\n')

    if (showPreview) {
      console.log('=== PREVIEW: What will be deleted ===\n')
      
      const [audits] = await db.execute('SELECT COUNT(*) as count FROM audits')
      console.log(`Audits: ${audits[0].count} records`)

      const [earnedBonuses] = await db.execute('SELECT COUNT(*) as count FROM earned_bonuses')
      console.log(`Earned Bonuses: ${earnedBonuses[0].count} records`)

      const [bonuses] = await db.execute('SELECT COUNT(*) as count FROM bonuses')
      console.log(`Bonuses: ${bonuses[0].count} records`)

      const [staff] = await db.execute('SELECT COUNT(*) as count FROM staff')
      console.log(`Staff: ${staff[0].count} records`)

      const [tasks] = await db.execute('SELECT COUNT(*) as count FROM tasks')
      console.log(`Tasks: ${tasks[0].count} records`)

      const [passwordResets] = await db.execute('SELECT COUNT(*) as count FROM password_resets')
      console.log(`Password Resets: ${passwordResets[0].count} records`)

      const [levelManagement] = await db.execute('SELECT COUNT(*) as count FROM level_management')
      console.log(`Level Management: ${levelManagement[0].count} records`)

      const [branches] = await db.execute('SELECT COUNT(*) as count FROM branches')
      console.log(`Branches: ${branches[0].count} records`)

      const [usersToDelete] = await db.execute(`
        SELECT COUNT(*) as count 
        FROM users u
        LEFT JOIN roles r ON u.role_id = r.id
        WHERE LOWER(r.name) NOT IN ('super admin', 'superadmin') OR r.name IS NULL
      `)
      console.log(`Users to delete: ${usersToDelete[0].count} records`)

      console.log('\n=== What will be KEPT ===\n')

      const [categories] = await db.execute('SELECT COUNT(*) as count FROM categories')
      console.log(`Categories: ${categories[0].count} records`)

      const [subcategories] = await db.execute('SELECT COUNT(*) as count FROM subcategories')
      console.log(`Subcategories: ${subcategories[0].count} records`)

      const [superAdmin] = await db.execute(`
        SELECT COUNT(*) as count
        FROM users u
        INNER JOIN roles r ON u.role_id = r.id
        WHERE LOWER(r.name) IN ('super admin', 'superadmin')
      `)
      console.log(`Super Admin users: ${superAdmin[0].count} records`)

      const proceed = await question('\nProceed with deletion? (yes/no): ')
      if (proceed.toLowerCase() !== 'yes') {
        console.log('Operation cancelled.')
        rl.close()
        process.exit(0)
      }
    }

    console.log('\nStarting database cleanup...\n')

    // Disable foreign key checks
    await db.execute('SET FOREIGN_KEY_CHECKS = 0')

    // Delete in order
    console.log('Deleting audits...')
    await db.execute('DELETE FROM audits')

    console.log('Deleting earned bonuses...')
    await db.execute('DELETE FROM earned_bonuses')

    console.log('Deleting bonuses...')
    await db.execute('DELETE FROM bonuses')

    console.log('Deleting staff...')
    await db.execute('DELETE FROM staff')

    console.log('Deleting tasks...')
    await db.execute('DELETE FROM tasks')

    console.log('Deleting password resets...')
    await db.execute('DELETE FROM password_resets')

    console.log('Deleting level management...')
    await db.execute('DELETE FROM level_management')

    console.log('Deleting branches...')
    await db.execute('DELETE FROM branches')

    // Get Super Admin role ID
    const [roleRows] = await db.execute(`
      SELECT id FROM roles WHERE LOWER(name) IN ('super admin', 'superadmin') LIMIT 1
    `)

    if (roleRows.length === 0) {
      console.log('\n⚠️  WARNING: No Super Admin role found!')
      console.log('Skipping user deletion to prevent data loss.')
    } else {
      const superAdminRoleId = roleRows[0].id
      console.log('Deleting users (except Super Admin)...')
      await db.execute('DELETE FROM users WHERE role_id != ? OR role_id IS NULL', [superAdminRoleId])
    }

    // Reset AUTO_INCREMENT
    console.log('Resetting AUTO_INCREMENT counters...')
    await db.execute('ALTER TABLE audits AUTO_INCREMENT = 1')
    await db.execute('ALTER TABLE earned_bonuses AUTO_INCREMENT = 1')
    await db.execute('ALTER TABLE bonuses AUTO_INCREMENT = 1')
    await db.execute('ALTER TABLE staff AUTO_INCREMENT = 1')
    await db.execute('ALTER TABLE tasks AUTO_INCREMENT = 1')
    await db.execute('ALTER TABLE password_resets AUTO_INCREMENT = 1')
    await db.execute('ALTER TABLE level_management AUTO_INCREMENT = 1')
    await db.execute('ALTER TABLE branches AUTO_INCREMENT = 1')

    // Re-enable foreign key checks
    await db.execute('SET FOREIGN_KEY_CHECKS = 1')

    // Verify cleanup
    console.log('\n=== Cleanup Complete! ===\n')
    console.log('Verification:')

    const [finalCategories] = await db.execute('SELECT COUNT(*) as count FROM categories')
    console.log(`Categories: ${finalCategories[0].count} records`)

    const [finalSubcategories] = await db.execute('SELECT COUNT(*) as count FROM subcategories')
    console.log(`Subcategories: ${finalSubcategories[0].count} records`)

    const [finalUsers] = await db.execute('SELECT COUNT(*) as count FROM users')
    console.log(`Users: ${finalUsers[0].count} records`)

    const [finalStaff] = await db.execute('SELECT COUNT(*) as count FROM staff')
    console.log(`Staff: ${finalStaff[0].count} records (should be 0)`)

    const [finalTasks] = await db.execute('SELECT COUNT(*) as count FROM tasks')
    console.log(`Tasks: ${finalTasks[0].count} records (should be 0)`)

    const [finalAudits] = await db.execute('SELECT COUNT(*) as count FROM audits')
    console.log(`Audits: ${finalAudits[0].count} records (should be 0)`)

    const [finalBranches] = await db.execute('SELECT COUNT(*) as count FROM branches')
    console.log(`Branches: ${finalBranches[0].count} records (should be 0)`)

    console.log('\n✅ Database cleared successfully!')

  } catch (error) {
    console.error('\n❌ Error during cleanup:', error.message)
    console.error(error.stack)
    process.exit(1)
  } finally {
    rl.close()
    process.exit(0)
  }
}

// Run the script
clearDatabase()
