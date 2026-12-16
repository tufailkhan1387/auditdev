import { BrowserRouter as Router, Routes, Route, Navigate } from 'react-router-dom'
import { Toaster } from 'react-hot-toast'
import Layout from './components/Layout'
import Dashboard from './pages/Dashboard'
import Categories from './pages/Categories'
import Subcategories from './pages/Subcategories'
import StaffManagement from './pages/StaffManagement'
import TaskManagement from './pages/TaskManagement'
import AuditingSystem from './pages/AuditingSystem'
import UserManagement from './pages/UserManagement'
import BranchesManagement from './pages/BranchesManagement'
import Shops from './pages/Shops'
import LevelManagement from './pages/LevelManagement'
import Reports from './pages/Reports'
import AuditingReport from './pages/AuditingReport'
import StaffAuditingReport from './pages/StaffAuditingReport'
import ManagerReports from './pages/ManagerReports'
import Profile from './pages/Profile'
import ForgotPassword from './pages/ForgotPassword'
import Login from './pages/Login'
import AuthCallback from './pages/AuthCallback'
import Forbidden from './pages/Forbidden'
import { usePermissions } from './hooks/usePermissions'
import { getTokenExpiresInMs, logoutExpiredSession } from './services/api'

// Redirect to first module user has access to (or dashboard, or profile)
const HomeRedirect = () => {
  const { canView, isSuperAdmin } = usePermissions()
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null

  if (!token) return <Navigate to="/login" replace />

  if (isSuperAdmin) return <Navigate to="/dashboard" replace />

  const modules = [
    { path: '/dashboard', permission: 'dashboard' },
    { path: '/categories', permission: 'categories' },
    { path: '/subcategories', permission: 'subcategories' },
    { path: '/staff', permission: 'staff' },
    { path: '/tasks', permission: 'tasks' },
    { path: '/auditing', permission: 'auditing' },
    { path: '/level-management', permission: 'level_management' },
    { path: '/users', permission: 'users' },
    { path: '/reports', permission: 'reports' }
  ]

  const firstAllowed = modules.find(m => canView(m.permission))
  return <Navigate to={firstAllowed?.path || '/profile'} replace />
}

// Protected Route Component
const ProtectedRoute = ({ children, requiredPermission }) => {
  const { canView, isSuperAdmin, permissions, roleId, roleName } = usePermissions()
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null

  // If no token, redirect to login
  if (!token) {
    return <Navigate to="/login" replace />
  }

  // Super admin bypasses all checks
  if (isSuperAdmin) {
    return children
  }

  // Dashboard access is controlled by permissions (same as other modules)

  // If no required permission specified, allow access (for routes that don't need specific permissions)
  if (!requiredPermission) {
    return children
  }

  // If user is authenticated but permissions haven't loaded yet, allow access temporarily
  // This can happen on initial page load - give it a moment for permissions to load
  if (token && (!permissions || permissions.length === 0)) {
    // If we have a roleId, user is authenticated - allow temporary access
    // Permissions will be checked on next render once they're loaded
    if (roleId) {
      return children
    }
    // If no roleId either, might be loading - allow access for dashboard only
    if (requiredPermission === 'dashboard.view' || requiredPermission === 'dashboard') {
      return children
    }
  }

  // Check permission
  const hasAccess = canView(requiredPermission)

  if (!hasAccess) {
    // Only log errors in development
    if (process.env.NODE_ENV === 'development') {
      console.warn(`⚠️ Access denied to ${requiredPermission}. User has ${permissions?.length || 0} permissions:`, permissions)
    }
    return <Navigate to="/403" replace />
  }

  return children
}

import { useState, useEffect } from 'react'

function App() {
  const [token, setToken] = useState(localStorage.getItem('token'))
  const { isSuperAdmin } = usePermissions()

  useEffect(() => {
    const handleAuthChange = () => {
      setToken(localStorage.getItem('token'))
    }
    window.addEventListener('auth-change', handleAuthChange)
    window.addEventListener('storage', handleAuthChange)
    return () => {
      window.removeEventListener('auth-change', handleAuthChange)
      window.removeEventListener('storage', handleAuthChange)
    }
  }, [])

  // Log out automatically when the token expires, even if no request is made
  useEffect(() => {
    if (!token) return
    const expiresInMs = getTokenExpiresInMs(token)
    if (expiresInMs == null) return
    if (expiresInMs <= 0) {
      logoutExpiredSession()
      return
    }
    // setTimeout supports at most ~24.8 days
    const timer = setTimeout(logoutExpiredSession, Math.min(expiresInMs, 2147483647))
    return () => clearTimeout(timer)
  }, [token])

  // If no token, only allow Login, ForgotPassword, and external auth callback
  if (!token) {
    return (
      <Router future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
        <Toaster position="top-right" />
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/forgot-password" element={<ForgotPassword />} />
          <Route path="/auth/callback" element={<AuthCallback />} />
          <Route path="/login/sso/callback" element={<AuthCallback />} />
          <Route path="*" element={<Navigate to="/login" replace />} />
        </Routes>
      </Router>
    )
  }

  // If authenticated, render full application with Layout
  return (
    <Router future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
      <Toaster position="top-right" />
      <Layout>
        <Routes>
          <Route path="/" element={<HomeRedirect />} />
          <Route path="/dashboard" element={<ProtectedRoute requiredPermission="dashboard"><Dashboard /></ProtectedRoute>} />
          <Route path="/reports" element={<ProtectedRoute requiredPermission="reports"><Reports /></ProtectedRoute>} />
          <Route path="/auditing-report" element={<ProtectedRoute requiredPermission="reports"><AuditingReport /></ProtectedRoute>} />
          <Route path="/staff-auditing-report" element={<ProtectedRoute requiredPermission="reports"><StaffAuditingReport /></ProtectedRoute>} />
          <Route path="/manager-reports" element={<ProtectedRoute requiredPermission="reports"><ManagerReports /></ProtectedRoute>} />
          <Route path="/additional-reports" element={<Navigate to="/manager-reports" replace />} />
          <Route path="/categories" element={<ProtectedRoute requiredPermission="categories"><Categories /></ProtectedRoute>} />
          <Route path="/subcategories" element={<ProtectedRoute requiredPermission="subcategories"><Subcategories /></ProtectedRoute>} />
          <Route path="/staff" element={<ProtectedRoute requiredPermission="staff"><StaffManagement /></ProtectedRoute>} />
          <Route path="/tasks" element={<ProtectedRoute requiredPermission="tasks"><TaskManagement /></ProtectedRoute>} />
          <Route path="/auditing" element={<ProtectedRoute requiredPermission="auditing"><AuditingSystem /></ProtectedRoute>} />
          <Route path="/users" element={<ProtectedRoute requiredPermission="users"><UserManagement /></ProtectedRoute>} />
          <Route path="/branches" element={<ProtectedRoute requiredPermission="branches"><BranchesManagement /></ProtectedRoute>} />
          <Route path="/shops" element={<ProtectedRoute requiredPermission="categories"><Shops /></ProtectedRoute>} />
          <Route path="/level-management" element={<ProtectedRoute requiredPermission="level_management"><LevelManagement /></ProtectedRoute>} />
          <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
          <Route path="/auth/callback" element={<AuthCallback />} />
          <Route path="/login/sso/callback" element={<AuthCallback />} />
          <Route path="/login" element={<Navigate to="/" replace />} />
          <Route path="/forgot-password" element={<Navigate to="/" replace />} />
          <Route path="/403" element={<Forbidden />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Layout>
    </Router>
  )
}

export default App


