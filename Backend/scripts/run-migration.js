const fs = require('fs')
const path = require('path')
const db = require('../config/database')

async function runMigration() {
  console.log('🚀 Running database migrations...\n')
  
  const migrationsDir = path.join(__dirname, '../migrations')
  if (!fs.existsSync(migrationsDir)) {
    console.error('❌ Migrations folder not found:', migrationsDir)
    process.exit(1)
  }
  
  const files = fs.readdirSync(migrationsDir)
    .filter(f => f.endsWith('.sql'))
    .sort()
  
  if (files.length === 0) {
    console.error('❌ No .sql files found in migrations folder')
    process.exit(1)
  }
  
  let allStatements = []
  const statementToFile = []
  for (const file of files) {
    const filePath = path.join(migrationsDir, file)
    const sql = fs.readFileSync(filePath, 'utf8')
    const cleanedSql = sql
      .split('\n')
      .map(line => {
        const commentIndex = line.indexOf('--')
        if (commentIndex >= 0) return line.substring(0, commentIndex)
        return line
      })
      .join('\n')
    const statements = cleanedSql
      .split(';')
      .map(s => s.trim())
      .filter(s => s.length > 0 && s.length > 10)
    for (const st of statements) {
      allStatements.push(st)
      statementToFile.push(file)
    }
  }
  
  console.log(`Found ${allStatements.length} SQL statement(s) across ${files.length} file(s)\n`)
  
  try {
    await db.execute('SELECT 1')
    console.log('✅ Database connection successful\n')
    
    for (let i = 0; i < allStatements.length; i++) {
      const statement = allStatements[i]
      const fromFile = statementToFile[i]
      if (!statement) continue
      
      try {
        console.log(`[${fromFile}] Executing statement ${i + 1}/${allStatements.length}...`)
        await db.execute(statement)
        console.log(`✅ Statement ${i + 1} executed successfully\n`)
      } catch (error) {
        if (error.code === 'ER_DUP_FIELDNAME' || error.code === 'ER_TABLE_EXISTS_ERROR' || error.code === 'ER_DUP_KEYNAME' || error.code === 'ER_CANT_DROP_FIELD_OR_KEY') {
          console.log(`⚠️  Statement ${i + 1} skipped (already applied): ${error.message}\n`)
        } else {
          console.error(`❌ Error executing statement ${i + 1}:`, error.message)
          console.error(`Statement: ${statement.substring(0, 100)}...\n`)
          throw error
        }
      }
    }
    
    console.log('✅ All migrations completed successfully!')
    
    // Verify the changes
    console.log('\n🔍 Verifying migration...')
    
    try {
      // Check if auto_approve_all_staff column exists
      const [categoryColumns] = await db.execute(`
        SELECT COLUMN_NAME 
        FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_SCHEMA = DATABASE() 
        AND TABLE_NAME = 'categories' 
        AND COLUMN_NAME = 'auto_approve_all_staff'
      `)
      
      if (categoryColumns.length > 0) {
        console.log('✅ auto_approve_all_staff column added to categories table')
      } else {
        console.log('⚠️  auto_approve_all_staff column not found (may already exist)')
      }
      
      // Check if audit_logs table exists
      const [auditLogsTable] = await db.execute(`
        SELECT TABLE_NAME 
        FROM INFORMATION_SCHEMA.TABLES 
        WHERE TABLE_SCHEMA = DATABASE() 
        AND TABLE_NAME = 'audit_logs'
      `)
      
      if (auditLogsTable.length > 0) {
        console.log('✅ audit_logs table created')
      } else {
        console.log('⚠️  audit_logs table not found (may already exist)')
      }
      
      // Check if audited_by_user_id column exists in audits table
      const [auditColumns] = await db.execute(`
        SELECT COLUMN_NAME 
        FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_SCHEMA = DATABASE() 
        AND TABLE_NAME = 'audits' 
        AND COLUMN_NAME = 'audited_by_user_id'
      `)
      
      if (auditColumns.length > 0) {
        console.log('✅ audited_by_user_id column added to audits table')
      } else {
        console.log('⚠️  audited_by_user_id column not found (may already exist)')
      }
      
      // Check if last_audited_at column exists in audits table
      const [lastAuditedColumns] = await db.execute(`
        SELECT COLUMN_NAME 
        FROM INFORMATION_SCHEMA.COLUMNS 
        WHERE TABLE_SCHEMA = DATABASE() 
        AND TABLE_NAME = 'audits' 
        AND COLUMN_NAME = 'last_audited_at'
      `)
      
      if (lastAuditedColumns.length > 0) {
        console.log('✅ last_audited_at column added to audits table')
      } else {
        console.log('⚠️  last_audited_at column not found (may already exist)')
      }
      
      // Check roles.branch_id (fix_roles_unique_per_branch)
      const [rolesBranchId] = await db.execute(`
        SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS
        WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'roles' AND COLUMN_NAME = 'branch_id'
      `)
      if (rolesBranchId.length > 0) {
        console.log('✅ roles.branch_id column exists (same role name allowed per branch)')
      } else {
        console.log('⚠️  roles.branch_id not found – run fix_roles_unique_per_branch.sql if branch role names fail')
      }
      
    } catch (verifyError) {
      console.error('⚠️  Verification error:', verifyError.message)
    }
    
    console.log('\n✅ Migration setup complete!')
    process.exit(0)
    
  } catch (error) {
    console.error('\n❌ Migration failed:', error.message)
    console.error('Error details:', error)
    process.exit(1)
  }
}

runMigration()
