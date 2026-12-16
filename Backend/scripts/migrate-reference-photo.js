const mysql = require('mysql2/promise')
const dotenv = require('dotenv')
const path = require('path')

dotenv.config({ path: path.join(__dirname, '.env') })

async function runMigration() {
  const connection = await mysql.createConnection({
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    database: process.env.DB_NAME || 'audit'
  })

  try {
    console.log('🚀 Running Task Reference Photo migration...')
    await connection.execute(`ALTER TABLE tasks ADD COLUMN IF NOT EXISTS reference_photo VARCHAR(255) DEFAULT NULL;`)
    console.log('✅ Migration completed successfully!')
  } catch (error) {
    if (error.errno === 1060) {
      console.log('⚠️  Column reference_photo already exists.')
    } else {
      console.error('❌ Migration failed:', error.message)
      process.exit(1)
    }
  } finally {
    await connection.end()
  }
}

runMigration()
