# Quick Start Guide

## After Running SQL Files

Once you've run the database SQL files (`DB/schema.sql`), follow these steps:

### 1. Backend Setup (5 minutes)

```bash
cd Backend
npm install
```

**Configure Database:**
- Copy `env.template` to `.env` (or create `.env` file)
- Edit `.env` and add your MySQL password:
  ```
  DB_PASSWORD=your_mysql_password
  ```

**Start Backend:**
```bash
npm start
```

✅ You should see: "✅ Database connected successfully"

### 2. Frontend Setup (2 minutes)

```bash
cd Frontend
npm install
npm run dev
```

✅ Open: `http://localhost:3000`

### 3. Create Admin User

**Option A: Via API (Easiest)**
```bash
# Using curl or Postman:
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

**Option B: Generate Password Hash**
```bash
cd Backend
npm run generate-password admin123
# Copy the hash and update DB/seed.sql, then run seed.sql
```

## That's It! 🎉

- Backend: `http://localhost:5000`
- Frontend: `http://localhost:3000`
- Login: admin / admin123

## Troubleshooting

**Database connection failed?**
- Check MySQL is running
- Verify password in `Backend/.env`
- Ensure database `employee_audit_db` exists

**Backend won't start?**
- Check port 5000 is free
- Verify all dependencies installed: `npm install`

**Frontend can't connect?**
- Ensure backend is running on port 5000
- Check browser console for errors

