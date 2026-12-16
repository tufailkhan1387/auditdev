const mysql = require('mysql2/promise');
(async () => {
  const db = await mysql.createConnection({
    host: 'localhost',
    user: 'root',
    password: '',
    database: 'employee_audit'
  });
  
  console.log('Final Force Fix - Moving Muhammad and Abubakr audits to April 3rd...');
  
  // Update Muhammad's latest audit
  const [res1] = await db.execute("UPDATE audits SET audit_date = '2026-04-03' WHERE staff_id = 28 AND (audit_date = '2026-04-02' OR audit_date IS NULL)");
  console.log(`Muhammad: ${res1.affectedRows} row(s) updated.`);
  
  // Update Abubakr's latest audit
  const [res2] = await db.execute("UPDATE audits SET audit_date = '2026-04-03' WHERE staff_id = 30 AND (audit_date = '2026-04-02' OR audit_date IS NULL)");
  console.log(`Abubakr: ${res2.affectedRows} row(s) updated.`);

  // Update audits 10011 and 10617 directly
  const [res3] = await db.execute("UPDATE audits SET audit_date = '2026-04-03' WHERE id IN (10011, 10617)");
  console.log(`IDs 10011/10617: ${res3.affectedRows} row(s) updated.`);

  console.log('--- Current Status for IDs 10011, 10617 ---');
  const [rows] = await db.execute("SELECT id, staff_id, CAST(audit_date AS CHAR) as date_val FROM audits WHERE id IN (10011, 10617)");
  console.log(JSON.stringify(rows));

  await db.end();
})();
