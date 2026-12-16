-- Seed Data for Employee Audit System
USE employee_audit_db;

-- Insert Default Roles
INSERT INTO roles (name, permissions) VALUES
('Super Admin', JSON_ARRAY('dashboard.view', 'categories.manage', 'staff.manage', 'tasks.manage', 'auditing.manage', 'bonus.manage', 'users.manage', 'branches.manage')),
('Branch Manager', JSON_ARRAY('dashboard.view', 'staff.manage', 'tasks.manage', 'auditing.manage')),
('Staff', JSON_ARRAY('dashboard.view'));

-- Insert Default Branches
INSERT INTO branches (name, address, phone, email) VALUES
('Main Branch', '123 Main Street, City, State 12345', '+1-234-567-8900', 'main@example.com'),
('North Branch', '456 North Avenue, City, State 12345', '+1-234-567-8901', 'north@example.com'),
('South Branch', '789 South Street, City, State 12345', '+1-234-567-8902', 'south@example.com');

-- Insert Default Super Admin User (password: admin123)
-- NOTE: You need to create the admin user through the API or use a proper bcrypt hash
-- The password hash below is a placeholder - replace it with a real bcrypt hash
-- You can generate one using: node -e "const bcrypt=require('bcryptjs');bcrypt.hash('admin123',10).then(h=>console.log(h))"
-- Or create the user through the registration API endpoint
-- INSERT INTO users (username, email, password, role_id, branch_id) VALUES
-- ('admin', 'admin@example.com', '$2a$10$YOUR_BCRYPT_HASH_HERE', 1, NULL);

-- Insert Sample Categories
INSERT INTO categories (name, weight, audit_points) VALUES
('Quality Assurance', 30.00, 100),
('Customer Service', 25.00, 80),
('Productivity', 25.00, 90),
('Compliance', 20.00, 70);

-- Insert Sample Subcategories
INSERT INTO subcategories (name, category_id) VALUES
('Code Review', 1),
('Testing', 1),
('Response Time', 2),
('Customer Satisfaction', 2),
('Task Completion', 3),
('Time Management', 3),
('Policy Adherence', 4),
('Documentation', 4);

-- Insert Sample Staff
INSERT INTO staff (name, designation, phone, address, branch_id) VALUES
('John Doe', 'Senior Developer', '+1-234-567-8900', '123 Main St, City', 1),
('Jane Smith', 'Project Manager', '+1-234-567-8901', '456 Oak Ave, City', 1),
('Mike Johnson', 'QA Engineer', '+1-234-567-8902', '789 Pine St, City', 2),
('Sarah Williams', 'Customer Support', '+1-234-567-8903', '321 Elm St, City', 2);

-- Insert Sample Tasks
INSERT INTO tasks (category_id, subcategory_id, level, points, branch_id) VALUES
(1, 1, 3, 50, NULL),
(1, 2, 2, 30, NULL),
(2, 3, 4, 75, NULL),
(2, 4, 3, 60, NULL),
(3, 5, 2, 40, NULL),
(3, 6, 1, 20, NULL),
(4, 7, 5, 100, NULL),
(4, 8, 3, 50, NULL);

-- Insert Sample Bonuses
INSERT INTO bonuses (name, points_required, reward) VALUES
('Bronze Bonus', 1000, '$100 Gift Card'),
('Silver Bonus', 2500, '$250 Gift Card'),
('Gold Bonus', 5000, '$500 Gift Card'),
('Platinum Bonus', 10000, '$1000 Gift Card');

