const db = require('../config/database')

async function fixSuperAdminPermissions() {
  console.log('🔧 Fixing Super Admin Permissions...\n')
  
  try {
    // Get all permissions that should be available
    const allPermissions = [
      'dashboard.view',
      'categories.view', 'categories.create', 'categories.edit', 'categories.delete',
      'subcategories.view', 'subcategories.create', 'subcategories.edit', 'subcategories.delete',
      'staff.view', 'staff.create', 'staff.edit', 'staff.delete',
      'tasks.view', 'tasks.create', 'tasks.edit', 'tasks.delete',
      'auditing.view', 'auditing.create', 'auditing.edit', 'auditing.delete',
      'level_management.view', 'level_management.create', 'level_management.edit', 'level_management.delete',
      'users.view', 'users.create', 'users.edit', 'users.delete',
      'branches.view', 'branches.create', 'branches.edit', 'branches.delete',
      'reports.view'
    ]
    
    // Find Super Admin role by name
    const [roles] = await db.execute(
      "SELECT * FROM roles WHERE LOWER(name) LIKE '%super admin%' OR LOWER(name) LIKE '%superadmin%'"
    )
    
    if (roles.length === 0) {
      console.log('❌ No Super Admin role found!')
      process.exit(1)
    }
    
    for (const role of roles) {
      console.log(`Updating role: ${role.name} (ID: ${role.id})`)
      
      const permissionsJson = JSON.stringify(allPermissions)
      await db.execute(
        'UPDATE roles SET permissions = ? WHERE id = ?',
        [permissionsJson, role.id]
      )
      
      console.log(`✅ Updated ${role.name} with ${allPermissions.length} permissions`)
    }
    
    // Also update role ID 1 if it exists and is different
    const [role1] = await db.execute('SELECT * FROM roles WHERE id = 1')
    if (role1.length > 0 && role1[0].name.toLowerCase() !== 'super admin') {
      console.log(`\n⚠️  Role ID 1 is "${role1[0].name}", not Super Admin`)
      console.log('   Consider updating Super Admin users to use role_id = 1, or update the code to check role name')
    }
    
    console.log('\n✅ Super Admin permissions fixed!')
    process.exit(0)
    
  } catch (error) {
    console.error('❌ Error:', error.message)
    console.error(error)
    process.exit(1)
  }
}

fixSuperAdminPermissions()
