const db = require('../config/database')

async function testAuditQuery() {
  console.log('🔍 Testing Audit Query Logic...\n')
  
  try {
    // Get a test staff member
    const [staff] = await db.execute('SELECT id, name, current_level FROM staff LIMIT 1')
    if (staff.length === 0) {
      console.log('❌ No staff members found')
      process.exit(1)
    }
    
    const testStaffId = staff[0].id
    const testLevel = staff[0].current_level || 1
    const testDate = new Date().toISOString().split('T')[0] // Today YYYY-MM-DD
    const testMonth = testDate.substring(0, 7) // YYYY-MM
    
    console.log(`Testing with:`)
    console.log(`  Staff ID: ${testStaffId}`)
    console.log(`  Staff Level: ${testLevel}`)
    console.log(`  Date: ${testDate}`)
    console.log(`  Month: ${testMonth}\n`)
    
    // Test 1: Query without level filter
    console.log('1️⃣ Query WITHOUT level filter:')
    const [auditsNoLevel] = await db.execute(
      `SELECT a.*, t.level as task_level 
       FROM audits a
       LEFT JOIN tasks t ON a.task_id = t.id
       WHERE a.staff_id = ?
         AND DATE_FORMAT(a.created_at, '%Y-%m') = ?
       ORDER BY a.created_at DESC`,
      [testStaffId, testMonth]
    )
    console.log(`   Found ${auditsNoLevel.length} audits`)
    if (auditsNoLevel.length > 0) {
      const levelCounts = {}
      auditsNoLevel.forEach(a => {
        const level = a.task_level || 'unknown'
        levelCounts[level] = (levelCounts[level] || 0) + 1
      })
      console.log(`   By level:`, levelCounts)
    }
    
    // Test 2: Query WITH level filter (matching staff level)
    console.log(`\n2️⃣ Query WITH level filter (level=${testLevel}):`)
    const [auditsWithLevel] = await db.execute(
      `SELECT a.*, t.level as task_level 
       FROM audits a
       LEFT JOIN tasks t ON a.task_id = t.id
       WHERE a.staff_id = ?
         AND DATE_FORMAT(a.created_at, '%Y-%m') = ?
         AND t.level = ?
       ORDER BY a.created_at DESC`,
      [testStaffId, testMonth, testLevel]
    )
    console.log(`   Found ${auditsWithLevel.length} audits`)
    
    // Test 3: Check if tasks exist for this level
    console.log(`\n3️⃣ Tasks available for level ${testLevel}:`)
    const [tasks] = await db.execute(
      'SELECT id, task_details, level FROM tasks WHERE level = ?',
      [testLevel]
    )
    console.log(`   Found ${tasks.length} tasks`)
    
    // Test 4: Check which tasks have audits
    if (tasks.length > 0) {
      console.log(`\n4️⃣ Checking which tasks have audits for staff ${testStaffId} in month ${testMonth}:`)
      const taskIds = tasks.map(t => t.id)
      const placeholders = taskIds.map(() => '?').join(',')
      const [auditsForTasks] = await db.execute(
        `SELECT task_id, COUNT(*) as count 
         FROM audits 
         WHERE staff_id = ? 
           AND task_id IN (${placeholders})
           AND DATE_FORMAT(created_at, '%Y-%m') = ?
         GROUP BY task_id`,
        [testStaffId, ...taskIds, testMonth]
      )
      
      const auditsByTask = {}
      auditsForTasks.forEach(a => {
        auditsByTask[a.task_id] = a.count
      })
      
      tasks.forEach(task => {
        const hasAudit = auditsByTask[task.id] > 0
        console.log(`   Task ${task.id}: ${hasAudit ? '✅ HAS audit' : '❌ NO audit'} - "${task.task_details.substring(0, 50)}..."`)
      })
    }
    
    // Test 5: Simulate the exact query used by the API
    console.log(`\n5️⃣ Simulating exact API query (with date=${testDate}, level=${testLevel}):`)
    const dateMonth = testDate.substring(0, 7)
    const [apiQueryResult] = await db.execute(
      `SELECT a.*, s.name as staff_name, s.designation, s.branch_id, c.name as category_name, 
              sub.name as subcategory_name, t.level as task_level, t.points as task_points, t.task_details,
              TIMESTAMPDIFF(MONTH, s.joining_date, CURDATE()) as months_worked
       FROM audits a
       LEFT JOIN staff s ON a.staff_id = s.id
       LEFT JOIN categories c ON a.category_id = c.id
       LEFT JOIN subcategories sub ON a.subcategory_id = sub.id
       LEFT JOIN tasks t ON a.task_id = t.id
       WHERE 1=1
         AND a.staff_id = ?
         AND DATE_FORMAT(a.created_at, '%Y-%m') = ?
         AND t.level = ?
       ORDER BY a.created_at DESC`,
      [testStaffId, dateMonth, testLevel]
    )
    console.log(`   API query returned ${apiQueryResult.length} audits`)
    
    if (apiQueryResult.length === 0 && auditsNoLevel.length > 0) {
      console.log(`\n⚠️  ISSUE FOUND: Level filter is excluding audits!`)
      console.log(`   Without level filter: ${auditsNoLevel.length} audits`)
      console.log(`   With level filter: ${apiQueryResult.length} audits`)
      console.log(`   This means audits exist but don't match the level filter.`)
    }
    
    console.log('\n✅ Test completed!')
    process.exit(0)
    
  } catch (error) {
    console.error('\n❌ Test failed:', error.message)
    console.error(error)
    process.exit(1)
  }
}

testAuditQuery()
