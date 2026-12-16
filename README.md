# Employee Audit System

A comprehensive HR management system for tracking employee performance, audits, tasks, and bonuses with multi-branch support.

## Project Structure

```
Employee Audit System New/
├── Frontend/          # React application with modern UI
├── Backend/          # Node.js Express API
└── DB/               # MySQL database schema and seed data
```

## Features

### Super Admin Dashboard
- **Dashboard**: Statistics and performance graphs
- **Categories (Axes)**: Manage audit categories with weight validation (≤100%)
- **Subcategories**: Organize subcategories under categories
- **Staff Management**: Add, edit, and manage staff members
- **Task Management**: Create tasks with levels (1-5) and points
- **Auditing System**: Assign and track audit tasks
- **Bonus System**: Configure bonus tiers and track earned bonuses
- **User Management**: Manage users, roles, and permissions
- **Branches Management**: Manage branches and view their progress

### Branch Features
- Automatic sync of categories, subcategories, and tasks
- Create additional branch-specific tasks
- Manage branch staff
- Assign tasks to staff
- Track progress independently
- Data isolation between branches

## Technology Stack

### Frontend
- React 18
- Vite
- React Router
- Tailwind CSS
- Framer Motion (animations)
- Recharts (graphs)
- Lucide React (icons)
- React Hot Toast (notifications)

### Backend
- Node.js
- Express.js
- MySQL2
- bcryptjs (password hashing)
- jsonwebtoken (authentication)
- CORS

### Database
- MySQL

## Getting Started

### Quick Setup (After Database is Created)

1. **Backend Setup**
   ```bash
   cd Backend
   npm install
   # Edit .env file with your MySQL credentials
   npm start
   ```

2. **Frontend Setup**
   ```bash
   cd Frontend
   npm install
   npm run dev
   ```

### Database Setup (Run First)

```bash
cd DB
mysql -u root -p < schema.sql
mysql -u root -p < seed.sql
```

Then update `Backend/.env` with your database credentials.

### Default Credentials
- Username: `admin`
- Password: `admin123`

**⚠️ Change default credentials in production!**

For detailed setup instructions, see [SETUP.md](./SETUP.md)

## API Endpoints

### Authentication
- `POST /api/auth/login` - User login
- `POST /api/auth/register` - User registration

### Categories
- `GET /api/categories` - Get all categories
- `POST /api/categories` - Create category
- `PUT /api/categories/:id` - Update category
- `DELETE /api/categories/:id` - Delete category
- `GET /api/categories/stats/total-weight` - Get total weight

### Subcategories
- `GET /api/subcategories` - Get all subcategories
- `POST /api/subcategories` - Create subcategory
- `PUT /api/subcategories/:id` - Update subcategory
- `DELETE /api/subcategories/:id` - Delete subcategory

### Staff
- `GET /api/staff` - Get all staff
- `POST /api/staff` - Create staff member
- `PUT /api/staff/:id` - Update staff member
- `DELETE /api/staff/:id` - Delete staff member

### Tasks
- `GET /api/tasks` - Get all tasks
- `POST /api/tasks` - Create task
- `PUT /api/tasks/:id` - Update task
- `DELETE /api/tasks/:id` - Delete task

### Audits
- `GET /api/audits` - Get all audits
- `POST /api/audits` - Create audit assignment
- `PUT /api/audits/:id` - Update audit status
- `DELETE /api/audits/:id` - Delete audit

### Bonuses
- `GET /api/bonuses` - Get all bonuses
- `GET /api/bonuses/earned` - Get earned bonuses
- `POST /api/bonuses` - Create bonus
- `POST /api/bonuses/check/:staffId` - Check and award bonuses

### Users
- `GET /api/users` - Get all users
- `POST /api/users` - Create user
- `PUT /api/users/:id` - Update user
- `DELETE /api/users/:id` - Delete user

### Branches
- `GET /api/branches` - Get all branches
- `POST /api/branches` - Create branch
- `PUT /api/branches/:id` - Update branch
- `DELETE /api/branches/:id` - Delete branch

### Dashboard
- `GET /api/dashboard/stats` - Get dashboard statistics
- `GET /api/dashboard/monthly-performance` - Get monthly performance data
- `GET /api/dashboard/category-distribution` - Get category distribution
- `GET /api/dashboard/branch-performance` - Get branch performance

## Key Features

### Category Weight Validation
- Total weight of all categories must not exceed 100%
- Real-time validation when creating/updating categories
- Visual feedback for weight status

### Task Levels
- Tasks have levels from 1 to 5
- Each level can have different point values
- Visual star rating display

### Bonus System
- Configure bonus tiers with point thresholds
- Automatic bonus detection when staff reaches threshold
- Track all earned bonuses

### Branch Isolation
- Each branch can only see their own data
- Super admin can view all branches
- Automatic sync of master data (categories, subcategories, tasks)

## UI Features

- Modern, sleek design with gradient colors
- Smooth animations using Framer Motion
- Responsive layout
- Interactive charts and graphs
- Real-time notifications
- Search and filter functionality
- Modal dialogs for forms
- Color-coded status indicators

## Development Notes

- Frontend runs on `http://localhost:3000`
- Backend runs on `http://localhost:5000`
- API proxy configured in Vite config
- CORS enabled for development

## License

This project is proprietary software.

