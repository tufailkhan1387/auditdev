# Employee Audit System - Complete Setup Guide

## Prerequisites
- Node.js (v16 or higher)
- MySQL Server
- npm or yarn

## Step-by-Step Setup

### 1. Database Setup

Run the SQL files to create the database:

```bash
# Navigate to DB folder
cd DB

# Run schema (creates database and tables)
mysql -u root -p < schema.sql

# Run seed data (optional - creates sample data)
mysql -u root -p < seed.sql
```

**Note**: Replace `root` with your MySQL username and enter password when prompted.

### 2. Backend Setup

```bash
# Navigate to Backend folder
cd Backend

# Install dependencies
npm install

# Configure database connection
# Edit .env file with your MySQL credentials:
# DB_HOST=localhost
# DB_USER=root
# DB_PASSWORD=your_password
# DB_NAME=employee_audit_db

# Start backend server
npm start
# or for development: npm run dev
```

**Verify Backend**: Visit `http://localhost:5000/api/health` - should return OK status.

### 3. Frontend Setup

```bash
# Navigate to Frontend folder
cd Frontend

# Install dependencies
npm install

# Start development server
npm run dev
```

**Open Browser**: Visit `http://localhost:3000`

## Create Admin User

After database is set up, create admin user:

### Option 1: Via API (Recommended)

```bash
# Generate password hash
cd Backend
npm run generate-password admin123

# Use the hash or create user via API:
POST http://localhost:5000/api/auth/register
{
  "username": "admin",
  "email": "admin@example.com",
  "password": "admin123",
  "role_id": 1,
  "branch_id": null
}
```

### Option 2: Via SQL

Update `DB/seed.sql` with proper bcrypt hash and run it.

## Default Credentials

- **Username**: admin
- **Password**: admin123

⚠️ **Change these in production!**

## Project Structure

```
Employee Audit System New/
├── Frontend/          # React app (port 3000)
├── Backend/           # Node.js API (port 5000)
└── DB/                # MySQL schema and seed data
```

## Troubleshooting

### Database Connection Issues
- Check MySQL is running: `mysql -u root -p`
- Verify credentials in `Backend/.env`
- Ensure database exists: `SHOW DATABASES;`

### Backend Issues
- Check port 5000 is available
- Verify database connection in console logs
- Check `.env` file exists and has correct values

### Frontend Issues
- Ensure backend is running on port 5000
- Check browser console for errors
- Verify API proxy in `vite.config.js`

## Development

- **Backend**: `http://localhost:5000`
- **Frontend**: `http://localhost:3000`
- **API Health**: `http://localhost:5000/api/health`

## Production Deployment

1. Build frontend: `cd Frontend && npm run build`
2. Set production environment variables
3. Use process manager (PM2) for backend
4. Configure reverse proxy (Nginx)
5. Update JWT_SECRET and database credentials

## Support

For issues, check:
- Backend console logs
- Frontend browser console
- Database connection status
- API endpoint responses

