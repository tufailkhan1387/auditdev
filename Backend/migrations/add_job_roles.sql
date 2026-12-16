-- Job Roles -> Levels -> Tasks (cloned version only, database audit_v2)
-- Each job role has its own levels. A level earns Audit Points (no money)
-- and defines how long a staff member stays in it before moving to the next level.

CREATE TABLE IF NOT EXISTS job_roles (
  id INT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(150) NOT NULL,
  description TEXT NULL,
  branch_id INT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_job_role_name (name)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

CREATE TABLE IF NOT EXISTS job_role_levels (
  id INT AUTO_INCREMENT PRIMARY KEY,
  job_role_id INT NOT NULL,
  level_number INT NOT NULL,
  name VARCHAR(150) NULL,
  audit_points DECIMAL(10,2) NOT NULL DEFAULT 0,
  -- Time spent in this level before the staff member moves up to the next level
  upgrade_after_value INT NOT NULL DEFAULT 0,
  upgrade_after_unit ENUM('days','months','years') NOT NULL DEFAULT 'months',
  description TEXT NULL,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  UNIQUE KEY uq_role_level (job_role_id, level_number),
  CONSTRAINT fk_job_role_levels_role FOREIGN KEY (job_role_id) REFERENCES job_roles (id) ON DELETE CASCADE
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_general_ci;

ALTER TABLE staff
  ADD COLUMN job_role_id INT NULL,
  ADD COLUMN level_since DATE NULL,
  ADD INDEX idx_staff_job_role (job_role_id);

ALTER TABLE tasks
  ADD COLUMN job_role_id INT NULL,
  ADD INDEX idx_tasks_job_role (job_role_id);
