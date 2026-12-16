-- Add details column to tasks table
USE employee_audit_db;

ALTER TABLE tasks ADD COLUMN details TEXT AFTER points;

