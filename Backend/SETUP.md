# Backend Setup Instructions

## Prerequisites
- Node.js (v16 or higher)
- MySQL Server installed and running
- Database created (run `DB/schema.sql` first)

## Quick Setup

1. **Install Dependencies**
   ```bash
   npm install
   ```

2. **Configure Database**
   
   **Option A: Interactive Setup (Recommended)**
   ```bash
   npm run setup
   ```
   Follow the prompts to configure your database connection.
   
   **Option B: Manual Setup**
   - Copy `env.template` to `.env`
   - Edit `.env` and update database credentials:
     ```
     DB_HOST=localhost
     DB_USER=root
     DB_PASSWORD=your_mysql_password
     DB_NAME=employee_audit_db
     ```

3. **Generate Admin Password Hash (Optional)**
   ```bash
   npm run generate-password admin123
   ```
   Copy the hash and use it when creating admin user via API or seed file.

4. **Start Server**
   ```bash
   npm start
   # or for development with auto-reload:
   npm run dev
   ```

## Verify Setup

1. Check if server is running:
   - Visit: `http://localhost:5000/api/health`
   - Should return: `{ "status": "OK", "message": "Employee Audit System API is running" }`

2. Check database connection:
   - Look for "✅ Database connected successfully" in console
   - If you see "❌ Database connection failed", check your `.env` file

## Create Admin User

After database is set up, create admin user via API:

```bash
POST http://localhost:5000/api/auth/register
Content-Type: application/json

{
  "username": "admin",
  "email": "admin@example.com",
  "password": "admin123",
  "role_id": 1,
  "branch_id": null
}
```

Or use the seed.sql file (after generating proper password hash).

## Default Configuration

- Port: 5000
- Database: employee_audit_db
- JWT Secret: Change in production!

## Troubleshooting

- **Database connection failed**: Check MySQL is running and credentials in `.env` are correct
- **Port already in use**: Change PORT in `.env` file
- **Module not found**: Run `npm install` again

