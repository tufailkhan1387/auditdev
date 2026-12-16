# Frontend Setup Instructions

## Prerequisites
- Node.js (v16 or higher)
- Backend server running on port 5000

## Quick Setup

1. **Install Dependencies**
   ```bash
   npm install
   ```

2. **Start Development Server**
   ```bash
   npm run dev
   ```

3. **Open Browser**
   - Visit: `http://localhost:3000`
   - The app will automatically connect to backend API

## Configuration

The frontend is configured to connect to backend at `http://localhost:5000/api`

To change the API URL, create a `.env` file in the Frontend folder:
```
VITE_API_URL=http://localhost:5000/api
```

## Build for Production

```bash
npm run build
```

The built files will be in the `dist` folder.

## Troubleshooting

- **Cannot connect to backend**: Make sure backend is running on port 5000
- **Module not found**: Run `npm install` again
- **Port 3000 already in use**: Vite will automatically use the next available port

