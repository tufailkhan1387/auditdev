-- Migration: Add reward_amount to level_management
USE employee_audit_db;

-- Add column if it doesn't exist
SET @exists := (
  SELECT COUNT(*)
  FROM INFORMATION_SCHEMA.COLUMNS
  WHERE TABLE_SCHEMA = DATABASE()
    AND TABLE_NAME = 'level_management'
    AND COLUMN_NAME = 'reward_amount'
);

SET @sql := IF(@exists = 0,
  'ALTER TABLE level_management ADD COLUMN reward_amount DECIMAL(10,2) NOT NULL DEFAULT 0 AFTER months_required;',
  'SELECT 1'
);
PREPARE stmt FROM @sql; EXECUTE stmt; DEALLOCATE PREPARE stmt;

-- Initialize defaults if NULLs exist (defensive)
UPDATE level_management SET reward_amount = IFNULL(reward_amount, 0);

