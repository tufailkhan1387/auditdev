-- Soft-delete support for users (external unsubscribe API).
-- Safe to run multiple times if your MySQL supports IF NOT EXISTS on ADD COLUMN;
-- the app also ensures these columns at runtime.

ALTER TABLE users
  ADD COLUMN IF NOT EXISTS is_deleted TINYINT(1) NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS deleted_at DATETIME NULL;

CREATE INDEX IF NOT EXISTS idx_users_is_deleted ON users (is_deleted);
