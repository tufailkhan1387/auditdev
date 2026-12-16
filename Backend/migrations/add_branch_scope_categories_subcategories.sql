-- Categories and subcategories: scope by branch_id (same as roles).
-- Super Admin created (branch_id NULL) -> visible only to Super Admin.
-- Branch created (branch_id = X) -> visible only to that branch.
-- Existing rows get branch_id = NULL so they stay Super Admin scope.

-- 1. Categories: add branch_id
ALTER TABLE `categories` ADD COLUMN `branch_id` int(11) DEFAULT NULL;
ALTER TABLE `categories` ADD KEY `branch_id` (`branch_id`);

-- 2. Subcategories: add branch_id
ALTER TABLE `subcategories` ADD COLUMN `branch_id` int(11) DEFAULT NULL;
ALTER TABLE `subcategories` ADD KEY `branch_id` (`branch_id`);

-- Optional FK (uncomment if branches table exists):
-- ALTER TABLE `categories` ADD CONSTRAINT `categories_ibfk_branch` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`) ON DELETE SET NULL;
-- ALTER TABLE `subcategories` ADD CONSTRAINT `subcategories_ibfk_branch` FOREIGN KEY (`branch_id`) REFERENCES `branches` (`id`) ON DELETE SET NULL;
