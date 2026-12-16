-- Database Updates for New Features
USE employee_audit_db;

-- Add task_details column to tasks table
ALTER TABLE tasks ADD COLUMN task_details TEXT;

-- Add joining_date to staff table
ALTER TABLE staff ADD COLUMN joining_date DATE;

-- Add current_level to staff table (to track their current level)
ALTER TABLE staff ADD COLUMN current_level INT DEFAULT 1;

-- Create Level Management Table
CREATE TABLE IF NOT EXISTS level_management (
    id INT AUTO_INCREMENT PRIMARY KEY,
    level INT NOT NULL UNIQUE,
    months_required INT NOT NULL DEFAULT 0,
    description TEXT,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    CHECK (level >= 1 AND level <= 6)
);

-- Insert default level management settings
INSERT IGNORE INTO level_management (level, months_required, description) VALUES
(1, 0, 'Entry Level - New Employee'),
(2, 6, 'Junior Level - After 6 months'),
(3, 12, 'Mid Level - After 12 months'),
(4, 24, 'Senior Level - After 24 months'),
(5, 36, 'Expert Level - After 36 months'),
(6, 36, 'Master Level - After 36 months');

