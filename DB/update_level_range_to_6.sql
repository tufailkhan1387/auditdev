-- Update level range to 1..6 across tables (MariaDB/MySQL)
-- Safe to run multiple times

USE employee_audit_db;

-- Helper: drop a CHECK constraint by name if it exists
-- (MariaDB syntax DROP CONSTRAINT, MySQL 8.0+ also accepts DROP CHECK)

-- 1) TASKS.level: allow 1..6
SELECT tc.CONSTRAINT_NAME INTO @tasks_chk
FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
JOIN INFORMATION_SCHEMA.CHECK_CONSTRAINTS cc
  ON tc.CONSTRAINT_NAME = cc.CONSTRAINT_NAME
  AND tc.CONSTRAINT_SCHEMA = cc.CONSTRAINT_SCHEMA
WHERE tc.TABLE_SCHEMA = DATABASE()
  AND tc.TABLE_NAME = 'tasks'
  AND tc.CONSTRAINT_TYPE = 'CHECK';

SET @drop_tasks_chk = IF(@tasks_chk IS NULL, 'SELECT 1', CONCAT('ALTER TABLE tasks DROP CONSTRAINT ', @tasks_chk));
PREPARE stmt FROM @drop_tasks_chk; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Re-add named check for clarity
SET @add_tasks_chk = 'ALTER TABLE tasks ADD CONSTRAINT tasks_level_chk CHECK (level >= 1 AND level <= 6)';
PREPARE stmt FROM @add_tasks_chk; EXECUTE stmt; DEALLOCATE PREPARE stmt;


-- 2) LEVEL_MANAGEMENT.level: allow 1..6
SELECT tc.CONSTRAINT_NAME INTO @lm_chk
FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
JOIN INFORMATION_SCHEMA.CHECK_CONSTRAINTS cc
  ON tc.CONSTRAINT_NAME = cc.CONSTRAINT_NAME
  AND tc.CONSTRAINT_SCHEMA = cc.CONSTRAINT_SCHEMA
WHERE tc.TABLE_SCHEMA = DATABASE()
  AND tc.TABLE_NAME = 'level_management'
  AND tc.CONSTRAINT_TYPE = 'CHECK';

SET @drop_lm_chk = IF(@lm_chk IS NULL, 'SELECT 1', CONCAT('ALTER TABLE level_management DROP CONSTRAINT ', @lm_chk));
PREPARE stmt FROM @drop_lm_chk; EXECUTE stmt; DEALLOCATE PREPARE stmt;

SET @add_lm_chk = 'ALTER TABLE level_management ADD CONSTRAINT level_management_level_chk CHECK (level >= 1 AND level <= 6)';
PREPARE stmt FROM @add_lm_chk; EXECUTE stmt; DEALLOCATE PREPARE stmt;


-- 3) Optionally seed/update Level 6 with a default months_required, adjust as needed
INSERT INTO level_management (level, months_required, description)
VALUES (6, 36, 'Master Level')
ON DUPLICATE KEY UPDATE
  months_required = VALUES(months_required),
  description     = VALUES(description);

-- Done

