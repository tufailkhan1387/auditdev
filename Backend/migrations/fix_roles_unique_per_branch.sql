-- Allow same role name in different scopes: Super Admin (branch_id NULL) and each branch (branch_id = branch id).
-- Super Admin can have role "Employee"; each branch can also have its own role "Employee".
-- Run once. If column/index already exists, errors may be skipped by your migration runner.

-- 1. Add branch_id to roles (nullable: NULL = Super Admin scope)
ALTER TABLE `roles` ADD COLUMN `branch_id` int(11) DEFAULT NULL;

-- 2. Drop global unique on name so same name can exist per scope
ALTER TABLE `roles` DROP INDEX `name`;

-- 3. Unique per (name, branch_id): one "Employee" for Super Admin (NULL), one per branch
ALTER TABLE `roles` ADD UNIQUE KEY `unique_role_name_branch` (`name`, `branch_id`);

-- Optional: FK to branches (uncomment if branches table exists and you want referential integrity)
-- ALTER TABLE `roles` ADD KEY `branch_id` (`branch_id`);
-- ALTER TABLE `roles` ADD CONSTRAINT `roles_ibfk_branch` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`) ON DELETE SET NULL;
