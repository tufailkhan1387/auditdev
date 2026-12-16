-- Fix tasks.level CHECK constraints to allow 1..6
-- Safe to run multiple times
USE employee_audit_db;

-- Drop any existing CHECK constraints on tasks that still enforce <= 5
SELECT GROUP_CONCAT(CONCAT('ALTER TABLE tasks DROP CONSTRAINT `', tc.CONSTRAINT_NAME, '`;') SEPARATOR ' ')
INTO @drop_sql
FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
JOIN INFORMATION_SCHEMA.CHECK_CONSTRAINTS cc
  ON tc.CONSTRAINT_NAME = cc.CONSTRAINT_NAME
  AND tc.CONSTRAINT_SCHEMA = cc.CONSTRAINT_SCHEMA
WHERE tc.TABLE_SCHEMA = DATABASE()
  AND tc.TABLE_NAME = 'tasks'
  AND tc.CONSTRAINT_TYPE = 'CHECK'
  AND (cc.CHECK_CLAUSE LIKE '%<= 5%' OR cc.CHECK_CLAUSE LIKE '%<=5%');

SET @drop_sql = IFNULL(@drop_sql, 'SELECT 1');
PREPARE stmt FROM @drop_sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Ensure the desired CHECK exists (add it if missing)
SET @need_add := (
  SELECT COUNT(*) = 0
  FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
  JOIN INFORMATION_SCHEMA.CHECK_CONSTRAINTS cc
    ON tc.CONSTRAINT_NAME = cc.CONSTRAINT_NAME
    AND tc.CONSTRAINT_SCHEMA = cc.CONSTRAINT_SCHEMA
  WHERE tc.TABLE_SCHEMA = DATABASE()
    AND tc.TABLE_NAME = 'tasks'
    AND tc.CONSTRAINT_TYPE = 'CHECK'
    AND cc.CHECK_CLAUSE LIKE '%level` >= 1%' AND cc.CHECK_CLAUSE LIKE '%<= 6%'
);

SET @add_sql = IF(@need_add, 'ALTER TABLE tasks ADD CONSTRAINT tasks_level_chk CHECK (level >= 1 AND level <= 6);', 'SELECT 1');
PREPARE stmt2 FROM @add_sql; EXECUTE stmt2; DEALLOCATE PREPARE stmt2;

-- Done

