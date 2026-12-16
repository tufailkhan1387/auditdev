import axios from 'axios'
import toast from 'react-hot-toast'

// Use proxy in development (Vite proxies /api to http://localhost:3041)
// In production, use full URL or set VITE_API_URL env variable
const isLocal =
  typeof window !== 'undefined' &&
  (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1')

// const API_BASE_URL = 'https://auditteam.toolkitpro.cloud/backend/api';
const API_BASE_URL = isLocal ? '/api' : 'https://auditteam.toolkitpro.cloud/backend/api'

const api = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json'
  },
  withCredentials: true
})

// Backend base URL (without /api) for serving static files
// const BACKEND_BASE_URL = 'https://auditteam.toolkitpro.cloud/backend'
const BACKEND_BASE_URL = isLocal ? '' : 'https://auditteam.toolkitpro.cloud/backend'

export const getImageUrl = (path) => {
  if (!path) return null
  if (path.startsWith('http')) return path
  
  // Normalize backslashes to forward slashes for cross-platform compatibility
  let p = String(path).replace(/\\/g, '/')
  
  // Handle filenames without the path prefix (backward compatibility / CSV imports)
  if (!p.startsWith('/') && !p.startsWith('uploads/')) {
    if (p.startsWith('task-')) {
      p = '/uploads/tasks/' + p
    } else if (p.startsWith('audit-')) {
      p = '/uploads/audits/' + p
    }
  }

  // Ensure leading slash
  if (!p.startsWith('/') && !p.startsWith('http')) {
    p = '/' + p
  }
  
  // If we are developing locally, use the Vite proxy to avoid CORS and domain issues
  if (isLocal) return p
  
  const base = BACKEND_BASE_URL.endsWith('/') ? BACKEND_BASE_URL.slice(0, -1) : BACKEND_BASE_URL
  return `${base}${p}`
}

// Add token to ALL requests - required for authenticated API calls
api.interceptors.request.use(
  (config) => {
    if (config.data instanceof FormData) {
      delete config.headers['Content-Type']
    }
    const token = localStorage.getItem('token')
    if (token) {
      config.headers.Authorization = `Bearer ${token}`
    }
    return config
  },
  (error) => {
    return Promise.reject(error)
  }
)

// Session expired / invalid: clear the login and let App show the login page
export const logoutExpiredSession = () => {
  if (!localStorage.getItem('token')) return
  localStorage.removeItem('token')
  localStorage.removeItem('user')
  toast.error('Your session has expired. Please log in again.', { id: 'session-expired' })
  window.dispatchEvent(new Event('auth-change'))
}

// Milliseconds until the stored JWT expires (null when it has no readable expiry)
export const getTokenExpiresInMs = (token) => {
  try {
    const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
    return payload.exp ? payload.exp * 1000 - Date.now() : null
  } catch {
    return null
  }
}

// Handle response errors
api.interceptors.response.use(
  (response) => response,
  (error) => {
    // Only a request that was sent with a login token means the session expired
    if (error.response?.status === 401 && error.config?.headers?.Authorization) {
      logoutExpiredSession()
      // The app switches to the login page; keep the request pending so pages don't show extra error toasts
      return new Promise(() => {})
    }
    return Promise.reject(error)
  }
)

export const getApiErrorMessage = (error, fallbackMessage = 'Something went wrong') => {
  return (
    error?.response?.data?.message ||
    error?.message ||
    fallbackMessage
  )
}

export default api

