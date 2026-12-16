# Database Setup Instructions

## Prerequisites
- MySQL Server installed and running
- MySQL client or MySQL Workbench

## Setup Steps

1. **Create Database and Tables**
   ```bash
   mysql -u root -p < schema.sql
   ```

2. **Insert Seed Data (Optional)**
   ```bash
   mysql -u root -p < seed.sql
   ```

3. **Update Backend Configuration**
   - Copy `.env.example` to `.env` in the Backend folder
   - Update database credentials in `.env`:
     ```
     DB_HOST=localhost
     DB_USER=root
     DB_PASSWORD=your_password
     DB_NAME=employee_audit_db
     ```

## Database Structure

### Main Tables
- **branches** - Branch information
- **roles** - User roles and permissions
- **users** - System users
- **categories** - Audit categories (Axes) with weights
- **subcategories** - Subcategories under categories
- **staff** - Staff members
- **tasks** - Tasks with levels (1-5) and points
- **audits** - Audit assignments and completions
- **bonuses** - Bonus tiers
- **earned_bonuses** - Track earned bonuses by staff

### Key Features
- Category weight validation (total must be ≤ 100%)
- Task levels from 1 to 5
- Branch-based data isolation
- Automatic point calculation
- Bonus tracking system

## Notes
- Default admin user: `admin` / `admin123` (change password in production!)
- All timestamps are automatically managed
- Foreign key constraints ensure data integrity
- Indexes are created for optimal query performance

