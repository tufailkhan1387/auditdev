/**
 * One-off: remove duplicate category names (keep one per name), then add UNIQUE key on categories.name
 * Run from Backend: node run-unique-name.js
 */
require('dotenv').config()
const db = require('./config/database')

async function run() {
  try {
    // 1. Find duplicate names and delete all but the row with the smallest id per name
    const [dupes] = await db.execute(`
      SELECT name, COUNT(*) as cnt, MIN(id) as keep_id
      FROM categories
      GROUP BY name
      HAVING cnt > 1
    `)
    if (dupes.length > 0) {
      console.log('Removing duplicate category names (keeping one per name)...')
      for (const row of dupes) {
        const [r] = await db.execute(
          'DELETE FROM categories WHERE name = ? AND id != ?',
          [row.name, row.keep_id]
        )
        console.log(`  "${row.name}": kept id ${row.keep_id}, removed ${row.cnt - 1} duplicate(s).`)
      }
    }

    // 2. Add UNIQUE key (ignore if already exists)
    try {
      await db.execute(`
        ALTER TABLE categories
        ADD UNIQUE KEY uniq_category_name (name)
      `)
      console.log('OK: UNIQUE KEY uniq_category_name (name) added to categories.')
    } catch (alterErr) {
      if (alterErr.code === 'ER_DUP_KEYNAME') {
        console.log('UNIQUE key uniq_category_name already exists.')
      } else {
        throw alterErr
      }
    }
  } catch (err) {
    console.error('Error:', err.message)
    process.exit(1)
  }
  process.exit(0)
}

run()
