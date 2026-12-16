-- Multi-date audit periods: one session spans multiple calendar dates until closed.

CREATE TABLE IF NOT EXISTS audit_sessions (
  id INT AUTO_INCREMENT PRIMARY KEY,
  staff_id INT NOT NULL,
  status ENUM('OPEN', 'CLOSED') NOT NULL DEFAULT 'OPEN',
  started_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  closed_at DATETIME NULL,
  closed_by_user_id INT NULL,
  KEY idx_audit_sessions_staff_status (staff_id, status),
  KEY idx_audit_sessions_staff_started (staff_id, started_at)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4;

ALTER TABLE audit_day_status
  ADD COLUMN IF NOT EXISTS audit_session_id INT NULL;

-- Application startup also runs ensureAuditDayStatusTable() and migrates legacy rows.
