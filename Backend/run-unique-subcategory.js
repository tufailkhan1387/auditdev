/**
 * One-off: remove duplicate (category_id, name) subcategories, then add UNIQUE key.
 * Run from Backend: node run-unique-subcategory.js
 */
require('dotenv').config()
const db = require('./config/database')

async function run() {
  try {
    // 1. Find duplicate (category_id, name) and delete all but the row with the smallest id
    const [dupes] = await db.execute(`
      SELECT category_id, name, COUNT(*) as cnt, MIN(id) as keep_id
      FROM subcategories
      GROUP BY category_id, name
      HAVING cnt > 1
    `)
    if (dupes.length > 0) {
      console.log('Removing duplicate subcategory names per category...')
      for (const row of dupes) {
        const [r] = await db.execute(
          'DELETE FROM subcategories WHERE category_id = ? AND name = ? AND id != ?',
          [row.category_id, row.name, row.keep_id]
        )
        console.log(`  category_id=${row.category_id}, "${row.name}": kept id ${row.keep_id}, removed ${row.cnt - 1} duplicate(s).`)
      }
    }

    // 2. Add UNIQUE key (ignore if already exists)
    try {
      await db.execute(`
        ALTER TABLE subcategories
        ADD UNIQUE KEY uniq_subcategory_name_per_category (category_id, name)
      `)
      console.log('OK: UNIQUE KEY uniq_subcategory_name_per_category (category_id, name) added to subcategories.')
    } catch (alterErr) {
      if (alterErr.code === 'ER_DUP_KEYNAME') {
        console.log('UNIQUE key uniq_subcategory_name_per_category already exists.')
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
