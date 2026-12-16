import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import toast from 'react-hot-toast'
import { authService } from '../services/apiService'
import { useI18n } from '../i18n.jsx'

const Login = () => {
  const { t } = useI18n()
  const [form, setForm] = useState({ email: '', password: '' })
  const [loading, setLoading] = useState(false)
  const navigate = useNavigate()

  useEffect(() => {
    const token = localStorage.getItem('token')
    if (token) {
      navigate('/', { replace: true })
    }
  }, [navigate])

  const submit = async (e) => {
    e.preventDefault()
    try {
      setLoading(true)
      // Send email + password
      const res = await authService.login({ email: form.email, password: form.password })
      const { token, user } = res.data || {}
      if (!token) throw new Error('No token returned')

      // Ensure permissions is an array
      if (user.permissions && typeof user.permissions === 'string') {
        try {
          user.permissions = JSON.parse(user.permissions)
        } catch {
          user.permissions = []
        }
      }
      if (!Array.isArray(user.permissions)) {
        user.permissions = []
      }

      // Preserve avatar_url: stored separately by email so it survives logout
      let existingAvatarUrl = null
      try {
        if (user.email) {
          existingAvatarUrl = localStorage.getItem(`avatar_${user.email}`) || null
        }
        // Fallback: try previous user object (same-browser, no logout edge case)
        if (!existingAvatarUrl) {
          const existingUser = localStorage.getItem('user')
          if (existingUser) {
            existingAvatarUrl = JSON.parse(existingUser)?.avatar_url || null
          }
        }
      } catch { /* ignore */ }

      // Ensure all required fields are present
      const userData = {
        id: user.id,
        username: user.username,
        email: user.email,
        role: user.role || user.role_name,
        roleId: user.roleId || user.role_id,
        role_id: user.role_id || user.roleId,
        branchId: user.branchId || user.branch_id,
        branchName: user.branchName || user.branch_name,
        permissions: user.permissions || [],
        avatar_url: existingAvatarUrl
      }

      // Debug: Log user data being stored (only in development)
      if (process.env.NODE_ENV === 'development') {
        console.log('🔐 Login - Storing user data:', {
          ...userData,
          permissionsCount: userData.permissions?.length || 0
        })
      }

      localStorage.setItem('token', token)
      localStorage.setItem('user', JSON.stringify(userData))
      window.dispatchEvent(new Event('auth-change'))

      // Verify what was stored
      if (process.env.NODE_ENV === 'development') {
        const stored = JSON.parse(localStorage.getItem('user'))
        console.log('🔐 Login - Verified stored data:', {
          permissions: stored.permissions,
          permissionsCount: stored.permissions?.length || 0,
          roleId: stored.roleId,
          role: stored.role
        })
      }
      toast.success('Welcome back!')
      // Redirect to home so HomeRedirect sends user to first module they can access (e.g. /tasks)
      navigate('/', { replace: true })
    } catch (err) {
      console.error(err)
      toast.error(err.response?.data?.error || t('login_failed'))
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="flex items-center justify-center min-h-[70vh]">
      <motion.div initial={{ opacity: 0, y: 20 }} animate={{ opacity: 1, y: 0 }} className="bg-white p-6 rounded-2xl shadow-lg w-full max-w-md">
        <h1 className="text-2xl font-bold text-gray-800 mb-4">{t('sign_in')}</h1>
        <form onSubmit={submit} className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">{t('email')}</label>
            <input
              type="email"
              value={form.email}
              onChange={(e) => setForm({ ...form, email: e.target.value })}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
              required
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-2">{t('password')}</label>
            <input
              type="password"
              value={form.password}
              onChange={(e) => setForm({ ...form, password: e.target.value })}
              className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
              required
            />
          </div>
          <button type="submit" disabled={loading} className="w-full px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors disabled:opacity-50">
            {loading ? t('signing_in') : t('sign_in')}
          </button>
          <button type="button" onClick={() => navigate('/forgot-password')} className="w-full text-sm text-primary-600 hover:text-primary-700 mt-2">
            {t('forgot_password')}
          </button>
        </form>
      </motion.div>
    </div>
  )
}

export default Login

