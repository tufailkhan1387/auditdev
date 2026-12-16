import { useEffect, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import toast from 'react-hot-toast'
import api from '../services/api'

/**
 * External SSO handoff.
 * Supported URLs:
 *   /auth/callback?token=<JWT>
 *   /login/sso/callback?token=<JWT>
 */
function decodeJwtPayload(token) {
  try {
    const parts = String(token || '').split('.')
    if (parts.length < 2) return null
    const json = atob(parts[1].replace(/-/g, '+').replace(/_/g, '/'))
    return JSON.parse(json)
  } catch {
    return null
  }
}

function isJwtExpired(payload) {
  if (!payload?.exp) return false
  return Number(payload.exp) * 1000 <= Date.now()
}

function buildUserFromPayload(payload, me = null) {
  let permissions = me?.permissions ?? payload.permissions ?? []
  if (typeof permissions === 'string') {
    try {
      permissions = JSON.parse(permissions)
    } catch {
      permissions = []
    }
  }
  if (!Array.isArray(permissions)) permissions = []

  return {
    id: me?.id ?? payload.id,
    username: me?.username ?? payload.username,
    email: me?.email || payload.email || null,
    role: me?.role_name || me?.role || payload.role,
    roleId: me?.role_id ?? me?.roleId ?? payload.roleId,
    role_id: me?.role_id ?? me?.roleId ?? payload.roleId,
    branchId: me?.branch_id ?? me?.branchId ?? payload.branchId ?? null,
    branchName: me?.branch_name ?? me?.branchName ?? null,
    permissions
  }
}

const AuthCallback = () => {
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const [status, setStatus] = useState('Signing you in…')

  useEffect(() => {
    let cancelled = false

    const run = async () => {
      const token = String(searchParams.get('token') || '').trim()
      if (!token) {
        setStatus('Missing token')
        toast.error('Login token missing')
        navigate('/login', { replace: true })
        return
      }

      const payload = decodeJwtPayload(token)
      if (!payload?.id) {
        setStatus('Invalid token')
        toast.error('Invalid login token')
        navigate('/login', { replace: true })
        return
      }

      if (isJwtExpired(payload)) {
        setStatus('Token expired')
        toast.error('Login token expired. Please try again.')
        navigate('/login', { replace: true })
        return
      }

      try {
        localStorage.setItem('token', token)

        let me = null
        try {
          const res = await api.get('/auth/me')
          me = res?.data || null
        } catch (e) {
          // Production sometimes fails /auth/me (path/secret). JWT already has user info — continue.
          console.warn('SSO /auth/me failed, using JWT payload:', e?.response?.status || e.message)
        }

        const userData = buildUserFromPayload(payload, me)
        localStorage.setItem('user', JSON.stringify(userData))
        window.dispatchEvent(new Event('auth-change'))

        if (!cancelled) {
          toast.success('Welcome back!')
          // Staff with only reports.view → go reports; else home redirect
          const perms = userData.permissions || []
          if (perms.includes('reports.view') && perms.length === 1) {
            navigate('/reports', { replace: true })
          } else {
            navigate('/', { replace: true })
          }
        }
      } catch (err) {
        console.error(err)
        localStorage.removeItem('token')
        localStorage.removeItem('user')
        if (!cancelled) {
          toast.error('External login failed')
          navigate('/login', { replace: true })
        }
      }
    }

    run()
    return () => {
      cancelled = true
    }
  }, [searchParams, navigate])

  return (
    <div className="min-h-screen flex items-center justify-center bg-slate-50">
      <div className="text-center space-y-2 p-6">
        <div className="text-lg font-semibold text-slate-800">{status}</div>
        <p className="text-sm text-slate-500">Please wait while we complete your login.</p>
      </div>
    </div>
  )
}

export default AuthCallback
