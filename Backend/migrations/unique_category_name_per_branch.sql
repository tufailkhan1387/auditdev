-- Enforce unique category name per branch (same branch cannot have two categories with the same name).
-- For branch users (branch_id = X): only one category per name per branch.
-- For Super Admin (branch_id NULL): MySQL allows multiple (NULL, name) in UNIQUE; the app rejects duplicates.

-- If you already have duplicate (branch_id, name) for non-NULL branch_id, remove duplicates before running:
-- e.g. DELETE c1 FROM categories c1 JOIN categories c2 ON c1.branch_id = c2.branch_id AND c1.name = c2.name AND c1.id > c2.id WHERE c1.branch_id IS NOT NULL;

ALTER TABLE `categories` ADD UNIQUE KEY `unique_category_name_per_branch` (`branch_id`, `name`);
