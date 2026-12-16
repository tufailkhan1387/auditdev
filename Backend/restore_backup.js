const fs = require('fs');
const db = require('./config/database');

async function restoreData() {
  const sqlFile = 'c:\\Users\\Zain\\Downloads\\limiria_employee (2).sql';
  
  try {
    console.log('--- Restoration Process Started ---');
    console.log(`Reading backup file: ${sqlFile}`);
    
    // Read the file with latin1 to preserve original bytes if it's an Excel dump
    // but the dump says utf8mb4. Let's try to detect.
    const fileContent = fs.readFileSync(sqlFile, 'utf8');
    const lines = fileContent.split('\n');

    console.log('Clearing existing (empty) tables just in case...');
    await db.query("SET FOREIGN_KEY_CHECKS = 0");
    await db.query("TRUNCATE TABLE `tasks`").catch(() => {});
    await db.query("TRUNCATE TABLE `audits`").catch(() => {});
    
    let currentTaskCount = 0;
    let currentAuditCount = 0;
    let activeStatement = '';
    let isCollecting = false;

    console.log('Searching for INSERT statements...');

    for (let line of lines) {
      const trimmed = line.trim();
      if (!trimmed) continue;

      // Start collecting if it's one of our target tables
      if (trimmed.startsWith('INSERT INTO `tasks`') || trimmed.startsWith('INSERT INTO `audits`')) {
        isCollecting = true;
        activeStatement = trimmed;
      } else if (isCollecting) {
        activeStatement += ' ' + trimmed;
      }

      // If we are collecting and hit a semicolon, execute it
      if (isCollecting && trimmed.endsWith(';')) {
        await db.query(activeStatement);
        if (activeStatement.includes('`tasks`')) currentTaskCount++;
        else currentAuditCount++;
        
        activeStatement = '';
        isCollecting = false;
        process.stdout.write('.'); // Progress indicator
      }
    }

    await db.query("SET FOREIGN_KEY_CHECKS = 1");

    console.log(`\n✅ RESTORATION SUCCESSFUL!`);
    console.log(`- Tasks Restored: ${currentTaskCount} groups of inserts`);
    console.log(`- Audits Restored: ${currentAuditCount} groups of inserts`);
    console.log('--- Restoration Process Finished ---');
    process.exit(0);
  } catch (error) {
    console.error('\n❌ Restoration Failed:', error.message);
    await db.query("SET FOREIGN_KEY_CHECKS = 1").catch(() => {});
    process.exit(1);
  }
}

restoreData();