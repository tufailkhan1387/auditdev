# Categories Page Debugging Guide

## Issue
Categories page is not loading.

## Debugging Steps

### 1. Check Backend Server
```bash
cd Backend
npm start
```
Verify: Server should show "Server is running on port 5000"

### 2. Test API Directly
Open browser console and run:
```javascript
fetch('http://localhost:5000/api/categories')
  .then(r => r.json())
  .then(data => console.log('Categories:', data))
  .catch(err => console.error('Error:', err))
```

### 3. Check Frontend Console
Open browser DevTools (F12) and check:
- Network tab: Look for `/api/categories` request
- Console tab: Look for any errors or debug logs
- Check if request is pending or failed

### 4. Verify API Base URL
The API should use `/api` (proxy) in development:
- Check `Frontend/src/services/api.js`
- Should be: `const API_BASE_URL = import.meta.env.VITE_API_URL || '/api'`

### 5. Check Vite Proxy
Verify `Frontend/vite.config.js` has proxy configured:
```javascript
proxy: {
  '/api': {
    target: 'http://localhost:5000',
    changeOrigin: true
  }
}
```

### 6. Common Issues

**Issue: Request fails with CORS error**
- Solution: Backend has CORS enabled, but check if proxy is working

**Issue: Request returns 404**
- Solution: Check if backend route is `/api/categories` (not `/categories`)

**Issue: Loading state never clears**
- Solution: Check if `setLoading(false)` is in `finally` block

**Issue: Response format incorrect**
- Solution: Axios wraps response in `response.data`, check if accessing correctly

### 7. Quick Fix
If still not working, try:
1. Restart backend server
2. Restart frontend dev server
3. Clear browser cache
4. Check browser console for specific errors

## Expected Behavior
1. Page loads → Shows "Loading categories..."
2. API call completes → Shows categories list or "No categories found"
3. Loading state clears → Page is interactive

