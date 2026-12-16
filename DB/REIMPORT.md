# Fix Database Import Error

## Error: #1054 - Unknown column 'category_id' in 'field list'

This error occurs when the table structure doesn't match the expected schema.

## Solution

### Option 1: Complete Reimport (Recommended)

```bash
# 1. Drop and recreate database
mysql -u root -p -e "DROP DATABASE IF EXISTS employee_audit_db;"
mysql -u root -p -e "CREATE DATABASE employee_audit_db;"

# 2. Import schema
mysql -u root -p < schema.sql

# 3. Import seed data
mysql -u root -p < seed.sql
```

### Option 2: Fix Existing Database

```bash
# Run the fix script
mysql -u root -p < fix_schema.sql

# Then import seed data
mysql -u root -p < seed.sql
```

### Option 3: Manual Fix in MySQL

```sql
-- Connect to MySQL
mysql -u root -p

-- Use the database
USE employee_audit_db;

-- Check what columns exist
DESCRIBE subcategories;
DESCRIBE tasks;
DESCRIBE audits;

-- If columns are missing, run fix_schema.sql
source fix_schema.sql;
source seed.sql;
```

## Verify Fix

```bash
# Check table structure
mysql -u root -p < check_tables.sql
```

Or manually:
```sql
USE employee_audit_db;
DESCRIBE subcategories;
DESCRIBE tasks;
```

You should see `category_id` column in:
- subcategories table
- tasks table  
- audits table

## Quick One-Liner Fix

```bash
mysql -u root -p employee_audit_db < fix_schema.sql && mysql -u root -p employee_audit_db < seed.sql
```

