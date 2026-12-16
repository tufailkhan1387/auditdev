-- Links staff rows to users (Staff role) for login; stores optional report access window.
-- The API also attempts to add these columns on first staff request if missing.

ALTER TABLE staff ADD COLUMN user_id INT NULL;
ALTER TABLE staff ADD COLUMN report_start_date DATE NULL;
ALTER TABLE staff ADD COLUMN report_end_date DATE NULL;
