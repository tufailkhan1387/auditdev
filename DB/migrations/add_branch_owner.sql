-- Migration: Add owner_user_id to branches for ownership-based RBAC
USE employee_audit_db;

ALTER TABLE branches
  ADD COLUMN IF NOT EXISTS owner_user_id INT NULL AFTER email;

-- Add FK if not exists (MariaDB prior to 10.6 doesn't support IF NOT EXISTS for FK; attempt guarded creation)
-- This will fail harmlessly if FK already exists.
ALTER TABLE branches
  ADD CONSTRAINT fk_branches_owner_user
  FOREIGN KEY (owner_user_id) REFERENCES users(id)
  ON DELETE SET NULL;

