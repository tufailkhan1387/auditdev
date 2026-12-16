const mysql = require('mysql2/promise');
(async () => {
  const db = await mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: '',
    database: 'employee_audit'
  });
  
  console.log('Correcting audit_date values for records updated today...');
  
  // Update audit_date for all records updated in the last 24 hours to be the current day (Apr 3)
  // We use current_date to ensure they are all tagged to today's business date.
  await db.execute("UPDATE audits SET audit_date = '2026-04-03' WHERE last_audited_at > NOW() - INTERVAL 12 HOUR");
  
  // Specific fix for identified records
  await db.execute("UPDATE audits SET audit_date = '2026-04-03' WHERE id IN (10011, 10617)");
  
  console.log('Done.');
  await db.end();
})();
