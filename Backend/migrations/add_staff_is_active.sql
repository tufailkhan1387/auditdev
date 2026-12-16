-- Add is_active column to staff table (1 = active, 0 = deactivated)
ALTER TABLE staff ADD COLUMN is_active TINYINT(1) NOT NULL DEFAULT 1;
