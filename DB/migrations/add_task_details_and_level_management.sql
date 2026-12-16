-- Migration: Add task details, joining date, and level management
USE employee_audit_db;

-- Add task details column to tasks table
ALTER TABLE tasks ADD COLUMN IF NOT EXISTS details TEXT;

-- Add joining_date to staff table
ALTER TABLE staff ADD COLUMN IF NOT EXISTS joining_date DATE;

-- Create level_management_settings table
CREATE TABLE IF NOT EXISTS level_management_settings (
    id INT AUTO_INCREMENT PRIMARY KEY,
    level INT NOT NULL UNIQUE CHECK (level >= 1 AND level <= 6),
    months_required INT NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP
);

-- Insert default level management settings
INSERT INTO level_management_settings (level, months_required) VALUES
(1, 0),
(2, 3),
(3, 6),
(4, 12),
(5, 24),
(6, 36)
ON DUPLICATE KEY UPDATE months_required = VALUES(months_required);

-- Add current_level to staff table (tracks employee's current level)
ALTER TABLE staff ADD COLUMN IF NOT EXISTS current_level INT DEFAULT 1 CHECK (current_level >= 1 AND current_level <= 6);

-- Add level_upgraded_at to staff table (tracks when level was last upgraded)
ALTER TABLE staff ADD COLUMN IF NOT EXISTS level_upgraded_at TIMESTAMP NULL;

