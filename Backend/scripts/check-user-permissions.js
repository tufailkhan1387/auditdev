const db = require('../config/database')

async function checkUserPermissions() {
  console.log('🔍 Checking User Permissions...\n')
  
  try {
    // Get all users with their roles and permissions
    const [users] = await db.execute(`
      SELECT u.id, u.username, u.email, 
             r.id as role_id, r.name as role_name, r.permissions
      FROM users u
      LEFT JOIN roles r ON u.role_id = r.id
      ORDER BY u.id
    `)
    
    console.log(`Found ${users.length} users:\n`)
    
    users.forEach(user => {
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
      
      console.log(`User: ${user.username} (ID: ${user.id})`)
      console.log(`  Role: ${user.role_name || 'N/A'} (ID: ${user.role_id || 'N/A'})`)
      console.log(`  Permissions: ${permissions.length > 0 ? JSON.stringify(permissions) : 'NONE - This user will not be able to access any modules!'}`)
      console.log('')
    })
    
    // Check all roles
    console.log('\n📋 All Roles:\n')
    const [roles] = await db.execute('SELECT * FROM roles ORDER BY id')
    
    roles.forEach(role => {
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
      
      console.log(`Role: ${role.name} (ID: ${role.id})`)
      console.log(`  Permissions: ${permissions.length > 0 ? JSON.stringify(permissions) : 'NONE - Users with this role cannot access any modules!'}`)
      console.log('')
    })
    
    console.log('✅ Check completed!')
    process.exit(0)
    
  } catch (error) {
    console.error('❌ Error:', error.message)
    console.error(error)
    process.exit(1)
  }
}

checkUserPermissions()
