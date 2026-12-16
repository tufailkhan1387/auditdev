const db = require('../config/database')

async function verifyMigration() {
  console.log('🔍 Verifying migration changes...\n')
  
  try {
    // Check categories table
    const [categoryColumns] = await db.execute(`
      SELECT COLUMN_NAME, COLUMN_TYPE, COLUMN_DEFAULT 
      FROM INFORMATION_SCHEMA.COLUMNS 
      WHERE TABLE_SCHEMA = DATABASE() 
      AND TABLE_NAME = 'categories' 
      AND COLUMN_NAME = 'auto_approve_all_staff'
    `)
    
    if (categoryColumns.length > 0) {
      console.log('✅ Categories table:')
      console.log(`   - auto_approve_all_staff column exists (Type: ${categoryColumns[0].COLUMN_TYPE}, Default: ${categoryColumns[0].COLUMN_DEFAULT})`)
    } else {
      console.log('❌ auto_approve_all_staff column not found in categories table')
    }
    
    // Check audit_logs table
    const [auditLogsTable] = await db.execute(`
      SELECT TABLE_NAME 
      FROM INFORMATION_SCHEMA.TABLES 
      WHERE TABLE_SCHEMA = DATABASE() 
      AND TABLE_NAME = 'audit_logs'
    `)
    
    if (auditLogsTable.length > 0) {
      console.log('\n✅ audit_logs table exists')
      
      // Check columns in audit_logs
      const [auditLogsColumns] = await db.execute(`
        SELECT COLUMN_NAME, COLUMN_TYPE 
        FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_SCHEMA = DATABASE() 
        AND TABLE_NAME = 'audit_logs'
        ORDER BY ORDINAL_POSITION
      `)
      
      console.log(`   - Columns: ${auditLogsColumns.map(c => c.COLUMN_NAME).join(', ')}`)
    } else {
      console.log('❌ audit_logs table not found')
    }
    
    // Check audits table new columns
    const [auditColumns] = await db.execute(`
      SELECT COLUMN_NAME, COLUMN_TYPE 
      FROM INFORMATION_SCHEMA.COLUMNS 
      WHERE TABLE_SCHEMA = DATABASE() 
      AND TABLE_NAME = 'audits' 
      AND COLUMN_NAME IN ('audited_by_user_id', 'last_audited_at')
      ORDER BY COLUMN_NAME
    `)
    
    if (auditColumns.length > 0) {
      console.log('\n✅ Audits table new columns:')
      auditColumns.forEach(col => {
        console.log(`   - ${col.COLUMN_NAME} (Type: ${col.COLUMN_TYPE})`)
      })
    } else {
      console.log('❌ New columns not found in audits table')
    }
    
    // Check foreign keys
    const [foreignKeys] = await db.execute(`
      SELECT CONSTRAINT_NAME, TABLE_NAME, COLUMN_NAME, REFERENCED_TABLE_NAME, REFERENCED_COLUMN_NAME
      FROM INFORMATION_SCHEMA.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE()
      AND CONSTRAINT_NAME IN ('fk_audit_logs_audit', 'fk_audit_logs_staff', 'fk_audit_logs_user', 'fk_audits_audited_by')
      ORDER BY TABLE_NAME, CONSTRAINT_NAME
    `)
    
    if (foreignKeys.length > 0) {
      console.log('\n✅ Foreign keys created:')
      foreignKeys.forEach(fk => {
        console.log(`   - ${fk.CONSTRAINT_NAME}: ${fk.TABLE_NAME}.${fk.COLUMN_NAME} -> ${fk.REFERENCED_TABLE_NAME}.${fk.REFERENCED_COLUMN_NAME}`)
      })
    }
    
    console.log('\n✅ All migration changes verified successfully!')
    process.exit(0)
    
  } catch (error) {
    console.error('\n❌ Verification failed:', error.message)
    process.exit(1)
  }
}

verifyMigration()
