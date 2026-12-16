const fs = require('fs');
const mysql = require('mysql2/promise');
const path = require('path');
require('dotenv').config();

async function importFullDatabase() {
  const sqlFile = 'c:\\Users\\Zain\\Downloads\\limiria_employee (2).sql';
  const dbName = 'audit_employee';

  // Connection settings without database first to create it
  const connectionConfig = {
    host: process.env.DB_HOST || 'localhost',
    user: process.env.DB_USER || 'root',
    password: process.env.DB_PASSWORD || '',
    multipleStatements: true, // Crucial for importing SQL dumps
    charset: 'utf8mb4'
  };

  try {
    console.log(`\n🚀 Starting Full Import: ${path.basename(sqlFile)}`);
    const connection = await mysql.createConnection(connectionConfig);

    // 1. Recreate database for a clean slate
    console.log(`Dropping and recreating database "${dbName}"...`);
    await connection.query(`DROP DATABASE IF EXISTS \`${dbName}\``);
    await connection.query(`CREATE DATABASE \`${dbName}\` CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci`);
    await connection.query(`USE \`${dbName}\``);

    // 2. Read the SQL file
    console.log('Reading SQL file content...');
    const sql = fs.readFileSync(sqlFile, 'utf8');

    // 3. Execute the SQL
    console.log('Executing SQL (this may take a moment)...');
    // We split by standard SQL dump markers if it's too big, but multipleStatements handles most cases
    await connection.query(sql);

    console.log(`\n✅ DATABASE IMPORTED SUCCESSFULLY!`);
    console.log(`Database Name: ${dbName}`);
    console.log(`Source File: ${sqlFile}`);
    
    await connection.end();
    process.exit(0);
  } catch (error) {
    console.error('\n❌ Import Failed:', error.message);
    process.exit(1);
  }
}

importFullDatabase();
