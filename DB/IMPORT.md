# Database Import Instructions

## Database Name
```
employee_audit_db
```

## Import Commands

### Option 1: Import Schema Only (Creates database and tables)
```bash
mysql -u root -p < schema.sql
```

### Option 2: Import Schema + Seed Data
```bash
# First import schema
mysql -u root -p < schema.sql

# Then import seed data (optional)
mysql -u root -p < seed.sql
```

### Option 3: Using MySQL Command Line
```sql
-- Connect to MySQL
mysql -u root -p

-- Then run:
source schema.sql;
source seed.sql;
```

### Option 4: Using MySQL Workbench
1. Open MySQL Workbench
2. Connect to your MySQL server
3. File → Open SQL Script
4. Select `schema.sql` and execute
5. (Optional) Select `seed.sql` and execute

## What Gets Created

**Database:** `employee_audit_db`

**Tables:**
- branches
- roles
- users
- categories
- subcategories
- staff
- tasks
- audits
- bonuses
- earned_bonuses

## Quick One-Liner (Windows PowerShell)
```powershell
mysql -u root -p -e "source schema.sql" employee_audit_db
```

## Quick One-Liner (Linux/Mac)
```bash
mysql -u root -p employee_audit_db < schema.sql
```

## Verify Import
```sql
-- Connect to MySQL
mysql -u root -p

-- Use the database
USE employee_audit_db;

-- Check tables
SHOW TABLES;

-- Check if data exists (if you ran seed.sql)
SELECT COUNT(*) FROM categories;
SELECT COUNT(*) FROM branches;
```

