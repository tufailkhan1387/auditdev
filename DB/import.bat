@echo off
echo ========================================
echo Employee Audit System - Database Import
echo ========================================
echo.
echo Database Name: employee_audit_db
echo.
echo This script will import the database schema.
echo You will be prompted for your MySQL root password.
echo.
pause

echo.
echo Importing schema.sql...
mysql -u root -p < schema.sql

if %ERRORLEVEL% EQU 0 (
    echo.
    echo ✅ Schema imported successfully!
    echo.
    set /p import_seed="Do you want to import seed data? (y/n): "
    if /i "%import_seed%"=="y" (
        echo.
        echo Importing seed.sql...
        mysql -u root -p < seed.sql
        if %ERRORLEVEL% EQU 0 (
            echo.
            echo ✅ Seed data imported successfully!
        ) else (
            echo.
            echo ❌ Seed data import failed!
        )
    )
) else (
    echo.
    echo ❌ Schema import failed!
    echo Please check your MySQL credentials and try again.
)

echo.
echo ========================================
echo Import process completed!
echo ========================================
pause

