-- Extends audit_day_status into a date-wise audit session table.
-- Safe to run multiple times; columns are added only if missing.

ALTER TABLE audit_day_status
  ADD COLUMN IF NOT EXISTS closed_at DATETIME NULL,
  ADD COLUMN IF NOT EXISTS closed_by_user_id INT NULL,
  ADD COLUMN IF NOT EXISTS copied_from_audit_date DATE NULL,
  ADD COLUMN IF NOT EXISTS completed_task_count INT NULL,
  ADD COLUMN IF NOT EXISTS total_task_count INT NULL;

-- MariaDB before 10.0.2 may not support IF NOT EXISTS on ADD COLUMN;
-- the application also ensures these columns at startup via ensureAuditDayStatusTable().
