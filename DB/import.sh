#!/bin/bash

echo "========================================"
echo "Employee Audit System - Database Import"
echo "========================================"
echo ""
echo "Database Name: employee_audit_db"
echo ""
echo "This script will import the database schema."
echo "You will be prompted for your MySQL root password."
echo ""
read -p "Press Enter to continue..."

echo ""
echo "Importing schema.sql..."
mysql -u root -p < schema.sql

if [ $? -eq 0 ]; then
    echo ""
    echo "✅ Schema imported successfully!"
    echo ""
    read -p "Do you want to import seed data? (y/n): " import_seed
    if [ "$import_seed" = "y" ] || [ "$import_seed" = "Y" ]; then
        echo ""
        echo "Importing seed.sql..."
        mysql -u root -p < seed.sql
        if [ $? -eq 0 ]; then
            echo ""
            echo "✅ Seed data imported successfully!"
        else
            echo ""
            echo "❌ Seed data import failed!"
        fi
    fi
else
    echo ""
    echo "❌ Schema import failed!"
    echo "Please check your MySQL credentials and try again."
fi

echo ""
echo "========================================"
echo "Import process completed!"
echo "========================================"

