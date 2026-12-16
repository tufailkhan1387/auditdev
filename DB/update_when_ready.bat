@echo off
echo ========================================
echo Employee Audit System - Database Update
echo ========================================
echo.
echo This script will update your database with new features.
echo Make sure XAMPP MySQL is running before proceeding!
echo.
pause

echo.
echo Updating database...
C:\xampp\mysql\bin\mysql.exe -u root employee_audit_db < updates.sql

if %ERRORLEVEL% EQU 0 (
    echo.
    echo ✅ Database updated successfully!
    echo.
    echo New features added:
    echo - task_details column in tasks table
    echo - joining_date and current_level in staff table
    echo - level_management table with default settings
    echo.
) else (
    echo.
    echo ❌ Database update failed!
    echo.
    echo Please check:
    echo 1. XAMPP MySQL is running
    echo 2. Database 'employee_audit_db' exists
    echo 3. You have proper permissions
    echo.
    echo You can also run manually:
    echo C:\xampp\mysql\bin\mysql.exe -u root employee_audit_db < updates.sql
    echo.
)

pause

