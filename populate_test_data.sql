-- Test Data Population Script
-- Run this to populate the database with sample data for testing
USE employee_audit_db;

-- Clear existing test data (optional - comment out if you want to keep existing data)
-- DELETE FROM audits;
-- DELETE FROM tasks;
-- DELETE FROM subcategories;
-- DELETE FROM categories;
-- DELETE FROM staff;
-- DELETE FROM bonuses;

-- Insert Categories
INSERT INTO categories (name, weight, audit_points) VALUES
('Quality Assurance', 30, 100),
('Customer Service', 25, 80),
('Productivity', 25, 90),
('Compliance', 20, 70)
ON DUPLICATE KEY UPDATE name=name;

-- Get category IDs (assuming they exist or were just created)
SET @qa_cat = (SELECT id FROM categories WHERE name = 'Quality Assurance' LIMIT 1);
SET @cs_cat = (SELECT id FROM categories WHERE name = 'Customer Service' LIMIT 1);
SET @prod_cat = (SELECT id FROM categories WHERE name = 'Productivity' LIMIT 1);
SET @comp_cat = (SELECT id FROM categories WHERE name = 'Compliance' LIMIT 1);

-- Insert Subcategories
INSERT INTO subcategories (name, category_id) VALUES
('Code Review', @qa_cat),
('Testing', @qa_cat),
('Performance', @qa_cat),
('Response Time', @cs_cat),
('Customer Satisfaction', @cs_cat),
('Task Completion', @prod_cat),
('Time Management', @prod_cat),
('Policy Adherence', @comp_cat),
('Documentation', @comp_cat)
ON DUPLICATE KEY UPDATE name=name;

-- Get subcategory IDs
SET @code_review = (SELECT id FROM subcategories WHERE name = 'Code Review' LIMIT 1);
SET @testing = (SELECT id FROM subcategories WHERE name = 'Testing' LIMIT 1);
SET @response_time = (SELECT id FROM subcategories WHERE name = 'Response Time' LIMIT 1);

-- Insert Staff
INSERT INTO staff (name, designation, phone, address, joining_date, current_level) VALUES
('John Doe', 'Senior Developer', '+1234567890', '123 Main St', '2023-01-15', 3),
('Jane Smith', 'Project Manager', '+1234567891', '456 Oak Ave', '2022-06-01', 4),
('Mike Johnson', 'QA Engineer', '+1234567892', '789 Pine St', '2023-08-20', 2),
('Sarah Williams', 'Customer Support', '+1234567893', '321 Elm St', '2023-03-10', 2),
('David Brown', 'Team Lead', '+1234567894', '654 Maple Ave', '2021-12-05', 5)
ON DUPLICATE KEY UPDATE name=name;

-- Get staff IDs
SET @john = (SELECT id FROM staff WHERE name = 'John Doe' LIMIT 1);
SET @jane = (SELECT id FROM staff WHERE name = 'Jane Smith' LIMIT 1);
SET @mike = (SELECT id FROM staff WHERE name = 'Mike Johnson' LIMIT 1);

-- Insert Tasks
INSERT INTO tasks (category_id, subcategory_id, level, points, task_details) VALUES
(@qa_cat, @code_review, 3, 50, 'Review code for quality, performance, and best practices'),
(@qa_cat, @code_review, 4, 75, 'Conduct thorough code review with detailed feedback'),
(@qa_cat, @testing, 2, 30, 'Perform unit and integration testing'),
(@qa_cat, @testing, 3, 50, 'Create comprehensive test suites'),
(@cs_cat, @response_time, 2, 25, 'Respond to customer inquiries within 2 hours'),
(@cs_cat, @response_time, 4, 75, 'Handle complex customer issues with quick resolution')
ON DUPLICATE KEY UPDATE task_details=task_details;

-- Get task IDs
SET @task1 = (SELECT id FROM tasks WHERE level = 3 AND points = 50 LIMIT 1);
SET @task2 = (SELECT id FROM tasks WHERE level = 2 AND points = 30 LIMIT 1);

-- Insert Audits
INSERT INTO audits (staff_id, category_id, subcategory_id, task_id, status, earned_points) VALUES
(@john, @qa_cat, @code_review, @task1, 'completed', 50),
(@jane, @qa_cat, @testing, @task2, 'pending', 0),
(@mike, @qa_cat, @code_review, @task1, 'completed', 50),
(@john, @cs_cat, @response_time, (SELECT id FROM tasks WHERE level = 2 AND points = 25 LIMIT 1), 'completed', 25)
ON DUPLICATE KEY UPDATE status=status;

-- Insert Bonuses
INSERT INTO bonuses (name, points_required, reward) VALUES
('Bronze Bonus', 1000, '$100 Gift Card'),
('Silver Bonus', 2500, '$250 Gift Card'),
('Gold Bonus', 5000, '$500 Gift Card'),
('Platinum Bonus', 10000, '$1000 Gift Card')
ON DUPLICATE KEY UPDATE name=name;

-- Insert Branches
INSERT INTO branches (name, address, phone, email) VALUES
('Main Branch', '123 Main St, City', '+1234567890', 'main@example.com'),
('North Branch', '456 North Ave, City', '+1234567891', 'north@example.com'),
('South Branch', '789 South St, City', '+1234567892', 'south@example.com')
ON DUPLICATE KEY UPDATE name=name;

SELECT 'Test data populated successfully!' as Status;

