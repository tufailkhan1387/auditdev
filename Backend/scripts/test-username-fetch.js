const db = require('../config/database')

async function testUsernameFetch() {
  console.log('🔍 Testing Username Fetch for Audit Updates...\n')
  
  try {
    // Test 1: Check if user ID 6 exists
    const [user6] = await db.execute('SELECT id, username FROM users WHERE id = 6')
    console.log('User ID 6:', user6.length > 0 ? user6[0] : 'NOT FOUND')
    
    // Test 2: Check audit with ID 120
    const [audit120] = await db.execute('SELECT * FROM audits WHERE id = 120')
    console.log('\nAudit ID 120:', audit120.length > 0 ? audit120[0] : 'NOT FOUND')
    
    if (audit120.length > 0) {
      const audit = audit120[0]
      console.log(`  audited_by_user_id: ${audit.audited_by_user_id}`)
      console.log(`  last_audited_at: ${audit.last_audited_at}`)
      
      // Test 3: Try the JOIN query
      const [joinedAudit] = await db.execute(
        `SELECT a.*, u.username as audited_by_username 
         FROM audits a 
         LEFT JOIN users u ON a.audited_by_user_id = u.id 
         WHERE a.id = 120`
      )
      
      console.log('\nJoined Query Result:')
      if (joinedAudit.length > 0) {
        console.log(`  audited_by_user_id: ${joinedAudit[0].audited_by_user_id}`)
        console.log(`  audited_by_username: ${joinedAudit[0].audited_by_username || 'NULL'}`)
      } else {
        console.log('  No result')
      }
      
      // Test 4: Check all users to see their IDs and usernames
      const [allUsers] = await db.execute('SELECT id, username FROM users LIMIT 10')
      console.log('\nAll Users (first 10):')
      allUsers.forEach(u => {
        console.log(`  ID: ${u.id}, Username: ${u.username}`)
      })
    }
    
    console.log('\n✅ Test completed!')
    process.exit(0)
    
  } catch (error) {
    console.error('\n❌ Test failed:', error.message)
    console.error(error)
    process.exit(1)
  }
}

testUsernameFetch()
