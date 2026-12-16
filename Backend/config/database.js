const mysql = require('mysql2')
const dotenv = require('dotenv')

const path = require('path')
dotenv.config({ path: path.join(__dirname, '..', '.env') })

const pool = mysql.createPool({
  host: process.env.DB_HOST || 'localhost',
  user: process.env.DB_USER || 'root',
  password: process.env.DB_PASSWORD || '',
  database: process.env.DB_NAME || 'audit',
  charset: 'utf8mb4',
  // Ensure mysql2 uses utf8mb4 at the protocol level
  // (value 255 = utf8mb4 in MySQL/MariaDB collation table)
  connectTimeout: 10000,
  waitForConnections: true,
  connectionLimit: 10,
  queueLimit: 0,
  enableKeepAlive: true,
  keepAliveInitialDelay: 0
})

// Force every new raw connection to use utf8mb4 before any query runs.
// This is the most reliable way in mysql2 to ensure Arabic, Urdu, French, and
// all Unicode text is stored and retrieved without corruption.
pool.on('connection', (connection) => {
  connection.query("SET NAMES 'utf8mb4' COLLATE 'utf8mb4_unicode_ci'", (err) => {
    if (err) console.error('[DB] Failed to SET NAMES utf8mb4:', err.message);
  });
})

const promisePool = pool.promise()

module.exports = promisePool
