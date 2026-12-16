-- Migration: Add password_hash to branches to allow branch-level password management
USE employee_audit_db;

ALTER TABLE branches
  ADD COLUMN IF NOT EXISTS password_hash VARCHAR(255) NULL AFTER email;

