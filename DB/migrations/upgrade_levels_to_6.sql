-- Migration: Upgrade system to support levels 1..6 everywhere
-- Safe to run multiple times (idempotent where possible)
-- Target DB: employee_audit_db (MariaDB/MySQL)

USE employee_audit_db;

-- 0) Seed/ensure level 6 exists in level_management
INSERT INTO level_management (level, months_required, description)
VALUES (6, 36, 'Master Level - After 36 months')
ON DUPLICATE KEY UPDATE
  months_required = VALUES(months_required),
  description = VALUES(description);

-- 1) Drop existing CHECK constraints that may still enforce <= 5
-- tasks.level
SELECT tc.CONSTRAINT_NAME INTO @tasks_chk
FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
JOIN INFORMATION_SCHEMA.CHECK_CONSTRAINTS cc
  ON tc.CONSTRAINT_NAME = cc.CONSTRAINT_NAME
  AND tc.CONSTRAINT_SCHEMA = cc.CONSTRAINT_SCHEMA
WHERE tc.TABLE_SCHEMA = DATABASE()
  AND tc.TABLE_NAME = 'tasks'
  AND tc.CONSTRAINT_TYPE = 'CHECK'
LIMIT 1;
SET @drop_tasks_chk = IF(@tasks_chk IS NULL, 'SELECT 1', CONCAT('ALTER TABLE tasks DROP CONSTRAINT ', @tasks_chk));
PREPARE stmt FROM @drop_tasks_chk; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- level_management.level
SELECT tc.CONSTRAINT_NAME INTO @lm_chk
FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
JOIN INFORMATION_SCHEMA.CHECK_CONSTRAINTS cc
  ON tc.CONSTRAINT_NAME = cc.CONSTRAINT_NAME
  AND tc.CONSTRAINT_SCHEMA = cc.CONSTRAINT_SCHEMA
WHERE tc.TABLE_SCHEMA = DATABASE()
  AND tc.TABLE_NAME = 'level_management'
  AND tc.CONSTRAINT_TYPE = 'CHECK'
LIMIT 1;
SET @drop_lm_chk = IF(@lm_chk IS NULL, 'SELECT 1', CONCAT('ALTER TABLE level_management DROP CONSTRAINT ', @lm_chk));
PREPARE stmt FROM @drop_lm_chk; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- staff.current_level (if a check exists)
SELECT tc.CONSTRAINT_NAME INTO @staff_chk
FROM INFORMATION_SCHEMA.TABLE_CONSTRAINTS tc
JOIN INFORMATION_SCHEMA.CHECK_CONSTRAINTS cc
  ON tc.CONSTRAINT_NAME = cc.CONSTRAINT_NAME
  AND tc.CONSTRAINT_SCHEMA = cc.CONSTRAINT_SCHEMA
WHERE tc.TABLE_SCHEMA = DATABASE()
  AND tc.TABLE_NAME = 'staff'
  AND tc.CONSTRAINT_TYPE = 'CHECK'
LIMIT 1;
SET @drop_staff_chk = IF(@staff_chk IS NULL, 'SELECT 1', CONCAT('ALTER TABLE staff DROP CONSTRAINT ', @staff_chk));
PREPARE stmt FROM @drop_staff_chk; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 2) Re-add named CHECK constraints enforcing 1..6
ALTER TABLE tasks ADD CONSTRAINT tasks_level_chk CHECK (level >= 1 AND level <= 6);
ALTER TABLE level_management ADD CONSTRAINT level_management_level_chk CHECK (level >= 1 AND level <= 6);
-- staff.current_level column may not have a check; add one if column exists
SET @add_staff_chk = IF(
  EXISTS(SELECT 1 FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME='staff' AND COLUMN_NAME='current_level'),
  'ALTER TABLE staff ADD CONSTRAINT staff_current_level_chk CHECK (current_level >= 1 AND current_level <= 6)',
  'SELECT 1'
);
PREPARE stmt FROM @add_staff_chk; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- 3) Clamp any out-of-range values to 6
UPDATE tasks SET level = 6 WHERE level > 6;
UPDATE staff SET current_level = 6 WHERE current_level > 6;

-- 4) Optional: ensure months_required defaults are non-negative
UPDATE level_management SET months_required = GREATEST(0, months_required);

-- Done.

