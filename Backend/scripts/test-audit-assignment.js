const db = require('../config/database')

async function testAuditAssignment() {
  console.log('🔍 Testing Audit Assignment Logic...\n')
  
  try {
    // Test 1: Check if staff members exist
    const [staff] = await db.execute('SELECT id, name, current_level, branch_id FROM staff LIMIT 5')
    console.log(`Found ${staff.length} staff members:\n`)
    staff.forEach(s => {
      console.log(`  - ${s.name} (ID: ${s.id}, Level: ${s.current_level}, Branch: ${s.branch_id})`)
    })
    
    if (staff.length === 0) {
      console.log('\n❌ No staff members found. Cannot test audit assignment.')
      process.exit(1)
    }
    
    // Test 2: Check tasks for a specific level
    const testLevel = staff[0].current_level || 1
    const [tasks] = await db.execute('SELECT id, task_details, level FROM tasks WHERE level = ? LIMIT 5', [testLevel])
    console.log(`\n📋 Found ${tasks.length} tasks for Level ${testLevel}:\n`)
    tasks.forEach(t => {
      console.log(`  - ${t.task_details} (ID: ${t.id}, Level: ${t.level})`)
    })
    
    if (tasks.length === 0) {
      console.log(`\n⚠️  No tasks found for Level ${testLevel}. Cannot test audit assignment.`)
      process.exit(1)
    }
    
    // Test 3: Check existing audits for a staff member
    const testStaffId = staff[0].id
    const testMonth = new Date().toISOString().substring(0, 7) // Current month YYYY-MM
    const [existingAudits] = await db.execute(
      `SELECT COUNT(*) as count FROM audits 
       WHERE staff_id = ? 
       AND DATE_FORMAT(created_at, '%Y-%m') = ?`,
      [testStaffId, testMonth]
    )
    
    console.log(`\n📊 Existing audits for staff ${testStaffId} in month ${testMonth}: ${existingAudits[0].count}`)
    
    // Test 4: Simulate auto-assignment
    console.log(`\n🔄 Simulating auto-assignment for staff ${testStaffId}, level ${testLevel}, month ${testMonth}...`)
    
    const targetDate = new Date(`${testMonth}-01`)
    const [result] = await db.execute(
      `
      SELECT COUNT(*) as count FROM tasks t
      WHERE t.level = ?
        AND NOT EXISTS (
          SELECT 1 FROM audits a
          WHERE a.staff_id = ?
            AND a.task_id = t.id
            AND DATE_FORMAT(a.created_at, '%Y-%m') = ?
        )
      `,
      [testLevel, testStaffId, testMonth]
    )
    
    console.log(`\n✅ Tasks available for auto-assignment: ${result[0].count}`)
    
    if (result[0].count > 0) {
      console.log(`\n💡 These tasks would be auto-assigned if auto_assign=true`)
    } else {
      console.log(`\n⚠️  All tasks already have audits for this month`)
    }
    
    // Test 5: Check what happens when we query with date filter
    const testDate = new Date().toISOString().split('T')[0] // Today's date YYYY-MM-DD
    const dateMonth = testDate.substring(0, 7)
    
    console.log(`\n🔍 Testing date filter: date=${testDate}, month=${dateMonth}`)
    
    const [auditsByDate] = await db.execute(
      `SELECT COUNT(*) as count FROM audits 
       WHERE staff_id = ? 
       AND DATE_FORMAT(created_at, '%Y-%m') = ?`,
      [testStaffId, dateMonth]
    )
    
    console.log(`\n📈 Audits found when filtering by date ${testDate} (month ${dateMonth}): ${auditsByDate[0].count}`)
    
    console.log('\n✅ Test completed!')
    process.exit(0)
    
  } catch (error) {
    console.error('\n❌ Test failed:', error.message)
    console.error(error)
    process.exit(1)
  }
}

testAuditAssignment()
