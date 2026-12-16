-- Enforce unique subcategory name per category (same category cannot have two subcategories with the same name).
-- If you have duplicate (category_id, name), remove them first (e.g. keep one per category_id+name), then run:
ALTER TABLE subcategories ADD UNIQUE KEY uniq_subcategory_name_per_category (category_id, name);
