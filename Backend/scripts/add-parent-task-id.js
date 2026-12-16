const mysql = require('mysql2/promise')
const dotenv = require('dotenv')
dotenv.config()

async function run() {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST,
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME
  })

  const [cols] = await db.execute("SHOW COLUMNS FROM tasks LIKE 'parent_task_id'")
  if (cols.length === 0) {
    await db.execute('ALTER TABLE tasks ADD COLUMN parent_task_id INT NULL DEFAULT NULL')
    console.log('✅ Column parent_task_id added successfully')
  } else {
    console.log('ℹ️  Column parent_task_id already exists')
  }

  await db.end()
}

run().catch(console.error)
