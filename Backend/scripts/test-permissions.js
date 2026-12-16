const db = require('../config/database')

async function testPermissions() {
  console.log('🧪 Testing Permission System...\n')
  
  try {
    // Test 1: Check all roles and their permissions
    console.log('📋 Test 1: All Roles and Permissions')
    console.log('='.repeat(50))
    const [roles] = await db.execute('SELECT * FROM roles ORDER BY id')
    
    for (const role of roles) {
      let permissions = role.permissions
      if (typeof permissions === 'string') {
        try {
          permissions = JSON.parse(permissions)
        } catch {
          permissions = []
        }
      }
      if (!Array.isArray(permissions)) {
        permissions = []
      }
      
      console.log(`\nRole: ${role.name} (ID: ${role.id})`)
      console.log(`  Permissions: ${permissions.length}`)
      if (permissions.length > 0) {
        console.log(`  List: ${permissions.slice(0, 5).join(', ')}${permissions.length > 5 ? '...' : ''}`)
      } else {
        console.log(`  ⚠️  WARNING: No permissions assigned!`)
      }
    }
    
    // Test 2: Check all users and their role permissions
    console.log('\n\n👥 Test 2: All Users and Their Permissions')
    console.log('='.repeat(50))
    const [users] = await db.execute(`
      SELECT u.id, u.username, u.email, r.id as role_id, r.name as role_name, r.permissions
      FROM users u
      LEFT JOIN roles r ON u.role_id = r.id
      ORDER BY u.id
    `)
    
    for (const user of users) {
      let permissions = user.permissions
      if (typeof permissions === 'string') {
        try {
          permissions = JSON.parse(permissions)
        } catch {
          permissions = []
        }
      }
      if (!Array.isArray(permissions)) {
        permissions = []
      }
      
      console.log(`\nUser: ${user.username} (ID: ${user.id}, Email: ${user.email})`)
      console.log(`  Role: ${user.role_name || 'N/A'} (ID: ${user.role_id || 'N/A'})`)
      console.log(`  Permissions: ${permissions.length}`)
      if (permissions.length === 0) {
        console.log(`  ⚠️  WARNING: User has no permissions!`)
      }
    }
    
    // Test 3: Check for common permission patterns
    console.log('\n\n🔍 Test 3: Permission Pattern Check')
    console.log('='.repeat(50))
    const allModules = ['dashboard', 'categories', 'subcategories', 'staff', 'tasks', 'auditing', 'level_management', 'users', 'branches', 'reports']
    const allActions = ['view', 'create', 'edit', 'delete']
    
    for (const role of roles) {
      let permissions = role.permissions
      if (typeof permissions === 'string') {
        try {
          permissions = JSON.parse(permissions)
        } catch {
          permissions = []
        }
      }
      if (!Array.isArray(permissions)) {
        permissions = []
      }
      
      console.log(`\n${role.name}:`)
      for (const module of allModules) {
        const modulePerms = permissions.filter(p => p.startsWith(`${module}.`))
        if (modulePerms.length > 0) {
          const actions = modulePerms.map(p => p.split('.')[1]).join(', ')
          console.log(`  ${module}: ${actions}`)
        }
      }
    }
    
    // Test 4: Verify Super Admin role
    console.log('\n\n👑 Test 4: Super Admin Verification')
    console.log('='.repeat(50))
    const superAdminRole = roles.find(r => r.id === 1 || r.name.toLowerCase().includes('super admin'))
    if (superAdminRole) {
      let permissions = superAdminRole.permissions
      if (typeof permissions === 'string') {
        try {
          permissions = JSON.parse(permissions)
        } catch {
          permissions = []
        }
      }
      if (!Array.isArray(permissions)) {
        permissions = []
      }
      
      console.log(`Super Admin Role: ${superAdminRole.name} (ID: ${superAdminRole.id})`)
      console.log(`Permissions: ${permissions.length}`)
      if (permissions.length === 0) {
        console.log(`  ⚠️  WARNING: Super Admin has no permissions! (This is OK - Super Admin bypasses checks)`)
      } else {
        console.log(`  ✅ Super Admin has ${permissions.length} permissions`)
      }
    } else {
      console.log('  ⚠️  WARNING: No Super Admin role found with ID=1 or name containing "Super Admin"')
    }
    
    console.log('\n\n✅ Permission system test completed!')
    process.exit(0)
    
  } catch (error) {
    console.error('❌ Error:', error.message)
    console.error(error)
    process.exit(1)
  }
}

testPermissions()
