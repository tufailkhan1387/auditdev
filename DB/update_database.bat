@echo off
echo ========================================
echo Updating Employee Audit Database
echo ========================================
echo.
echo Make sure XAMPP MySQL is running!
echo.
pause

C:\xampp\mysql\bin\mysql.exe -u root employee_audit_db < updates.sql

if %ERRORLEVEL% EQU 0 (
    echo.
    echo ✅ Database updated successfully!
) else (
    echo.
    echo ❌ Database update failed!
    echo Please check:
    echo 1. XAMPP MySQL is running
    echo 2. Database 'employee_audit_db' exists
    echo 3. You have proper permissions
)

pause

