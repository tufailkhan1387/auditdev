import { useEffect, useState } from 'react'
import { motion } from 'framer-motion'
import toast from 'react-hot-toast'
import { userService, authService } from '../services/apiService'
import { useNavigate } from 'react-router-dom'
import { useI18n } from '../i18n.jsx'
import { TrendingUp, Pencil } from 'lucide-react'

const Profile = () => {
  const { t } = useI18n()
  const [user, setUser] = useState(null)
  const [stats, setStats] = useState({ level: '—', bonus: 0, total_assigned_tasks: 0, completed_tasks: 0 })
  const [form, setForm] = useState({
    username: '',
    email: '',
    current_password: '',
    new_password: '',
    confirm_password: ''
  })
  const [saving, setSaving] = useState(false)
  const [loadingStats, setLoadingStats] = useState(true)
  const navigate = useNavigate()

  useEffect(() => {
    loadUser()
  }, [])

  useEffect(() => {
    if (user?.id) {
      loadProfileStats()
    }
  }, [user?.id])

  const loadUser = async () => {
    try {
      const cachedStr = localStorage.getItem('user')
      const cached = cachedStr ? JSON.parse(cachedStr) : null
      if (cached) {
        setUser(cached)
        setForm((f) => ({
          ...f,
          username: cached.username || '',
          email: cached.email || ''
        }))
      }
      let userId = cached?.id
      if (!userId) {
        try {
          const resMe = await fetch('/api/auth/me', { credentials: 'include' })
          if (resMe.status === 200) {
            const u = await resMe.json()
            userId = u.id
          }
        } catch {}
        if (!userId) {
          navigate('/login', { replace: true })
          return
        }
      }
      const res = await userService.getById(userId)
      const u = res.data
      // Resolve avatar: prefer cached user object, then fall back to the email-keyed persistent store
      const resolvedAvatar =
        cached?.avatar_url ||
        (u.email ? localStorage.getItem(`avatar_${u.email}`) : null) ||
        null
      const current = {
        id: u.id,
        username: u.username,
        email: u.email,
        role_id: u.role_id,
        branch_id: u.branch_id,
        role: u.role_name,
        branchName: u.branch_name,
        avatar_url: resolvedAvatar
      }
      setUser(current)
      setForm((f) => ({
        ...f,
        username: current.username,
        email: current.email
      }))
      localStorage.setItem('user', JSON.stringify(current))
    } catch (e) {
      console.error('Failed to load profile', e)
      if (e?.response?.status === 401) {
        localStorage.removeItem('token')
        localStorage.removeItem('user')
        navigate('/login', { replace: true })
        return
      }
      toast.error(e?.response?.data?.error || t('failed_to_load_profile'))
    }
  }

  const loadProfileStats = async () => {
    try {
      setLoadingStats(true)
      const res = await authService.getProfileStats()
      if (res.data) {
        setStats({
          level: res.data.level || '—',
          bonus: res.data.bonus ?? 0,
          total_assigned_tasks: res.data.total_assigned_tasks ?? 0,
          completed_tasks: res.data.completed_tasks ?? 0
        })
      }
    } catch (err) {
      if (err?.response?.status !== 404) console.error('Failed to load profile stats', err)
      setStats({
        level: user?.role || '—',
        bonus: 0,
        total_assigned_tasks: 0,
        completed_tasks: 0
      })
    } finally {
      setLoadingStats(false)
    }
  }

  const handleSave = async (e) => {
    e.preventDefault()
    if (!user?.id) return toast.error(t('no_user_session'))

    const changingPassword = form.new_password.trim().length > 0
    if (changingPassword) {
      if (!form.current_password.trim()) {
        toast.error(t('current_password_required') || 'Current password is required to set a new password')
        return
      }
      if (form.new_password.length < 6) {
        toast.error(t('password_min_length') || 'New password must be at least 6 characters')
        return
      }
      if (form.new_password !== form.confirm_password) {
        toast.error(t('passwords_no_match'))
        return
      }
    }

    try {
      setSaving(true)
      let didUpdateWithPassword = false
      if (changingPassword) {
        try {
          await authService.changePassword({
            current_password: form.current_password,
            new_password: form.new_password
          })
          toast.success(t('password_changed') || 'Password changed successfully')
        } catch (pwErr) {
          if (pwErr?.response?.status === 404) {
            await userService.update(user.id, {
              username: form.username,
              email: form.email,
              password: form.new_password,
              role_id: user.role_id,
              branch_id: user.branch_id
            })
            didUpdateWithPassword = true
            toast.success(t('password_changed') || 'Password changed successfully')
          } else throw pwErr
        }
        setForm((f) => ({ ...f, current_password: '', new_password: '', confirm_password: '' }))
      }
      if (!didUpdateWithPassword) {
        await userService.update(user.id, {
          username: form.username,
          email: form.email,
          role_id: user.role_id,
          branch_id: user.branch_id
        })
      }
      const updated = { ...user, username: form.username, email: form.email, avatar_url: user.avatar_url }
      localStorage.setItem('user', JSON.stringify(updated))
      setUser(updated)
      window.dispatchEvent(new Event('user-updated'))
      toast.success(t('profile_updated'))
    } catch (err) {
      console.error(err)
      const msg = err?.response?.data?.error || t('failed_to_update_profile')
      toast.error(msg)
    } finally {
      setSaving(false)
    }
  }

  if (!user) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-gray-500">{t('loading_profile')}</div>
      </div>
    )
  }

  const statItems = [
    { icon: TrendingUp, label: t('level_label'), value: stats.level }
  ]

  return (
    <div className="space-y-6">
      <motion.div initial={{ opacity: 0, y: -20 }} animate={{ opacity: 1, y: 0 }}>
        <h1 className="text-3xl font-bold text-gray-800">{t('profile')}</h1>
        <p className="text-gray-600 mt-1">{t('profile_subtitle') || 'Update your account and view your stats'}</p>
      </motion.div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left column: image, name, role, stats */}
        <motion.div
          initial={{ opacity: 0, x: -20 }}
          animate={{ opacity: 1, x: 0 }}
          className="lg:col-span-1 bg-white rounded-2xl shadow-lg p-6"
        >
          <div className="flex flex-col items-center text-center">
            <label className="relative inline-block cursor-pointer group">
              <input
                type="file"
                accept="image/*"
                className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  if (!file) return
                  const max = 2 * 1024 * 1024
                  if (file.size > max) {
                    toast.error(t('image_size_error') || 'Image must be under 2MB')
                    e.target.value = ''
                    return
                  }
                  const reader = new FileReader()
                  reader.onload = () => {
                    const dataUrl = reader.result
                    const updated = { ...user, avatar_url: dataUrl }
                    setUser(updated)
                    localStorage.setItem('user', JSON.stringify(updated))
                    // Also persist avatar separately keyed by email so it survives logout
                    if (user.email) {
                      localStorage.setItem(`avatar_${user.email}`, dataUrl)
                    }
                    window.dispatchEvent(new Event('user-updated'))
                    toast.success(t('avatar_updated') || 'Avatar updated')
                  }
                  reader.onerror = () => toast.error(t('failed_to_read_image') || 'Failed to read image')
                  reader.readAsDataURL(file)
                  e.target.value = ''
                }}
              />
              {user.avatar_url ? (
                <img
                  src={user.avatar_url}
                  alt=""
                  className="w-24 h-24 rounded-full object-cover border-4 border-primary-100"
                />
              ) : (
                <div className="w-24 h-24 bg-gradient-to-br from-primary-500 to-secondary-500 rounded-full flex items-center justify-center text-white text-3xl font-bold border-4 border-primary-100">
                  {(form.username || 'U').slice(0, 1).toUpperCase()}
                </div>
              )}
              <span className="absolute bottom-0 right-0 w-8 h-8 bg-primary-600 rounded-full flex items-center justify-center shadow-lg group-hover:bg-primary-700 transition-colors pointer-events-none">
                <Pencil className="w-4 h-4 text-white" />
              </span>
            </label>
            <h2 className="mt-4 text-xl font-bold text-gray-800">{form.username || user.username}</h2>
            <p className="text-sm text-gray-500 mt-1">{user.role || t('role')}</p>
          </div>

          <div className="mt-6 border-t border-gray-100 pt-4 space-y-3">
            {loadingStats ? (
              <p className="text-sm text-gray-500 text-center">{t('loading')}</p>
            ) : (
              statItems.map((item, idx) => {
                const Icon = item.icon
                return (
                  <div
                    key={idx}
                    className="flex items-center gap-3 p-3 rounded-lg bg-gray-50 hover:bg-gray-100 transition-colors"
                  >
                    <div className="flex-shrink-0 w-9 h-9 rounded-lg bg-primary-50 flex items-center justify-center">
                      <Icon className="w-5 h-5 text-primary-600" />
                    </div>
                    <div className="flex-1 min-w-0 text-left">
                      <p className="text-xs font-medium text-gray-500 truncate">{item.label}</p>
                      <p className="text-sm font-semibold text-gray-800">
                        {typeof item.value === 'number' ? item.value : item.value}
                      </p>
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </motion.div>

        {/* Right column: form */}
        <motion.div
          initial={{ opacity: 0, x: 20 }}
          animate={{ opacity: 1, x: 0 }}
          className="lg:col-span-2 bg-white rounded-2xl shadow-lg p-6"
        >
          <h3 className="text-lg font-semibold text-gray-800 mb-4">
            {t('personal_details') || 'Personal details'}
          </h3>
          <form onSubmit={handleSave} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">{t('name')}</label>
              <input
                type="text"
                required
                value={form.username}
                onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                placeholder={t('your_name') || 'Your name'}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">{t('email')}</label>
              <input
                type="email"
                required
                value={form.email}
                onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                placeholder={t('email_placeholder') || 'Email'}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                {t('current_password') || 'Current password'}
              </label>
              <input
                type="password"
                value={form.current_password}
                onChange={(e) => setForm((f) => ({ ...f, current_password: e.target.value }))}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                placeholder={t('current_password_placeholder') || 'Enter current password to change it'}
                autoComplete="current-password"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                {t('new_password') || 'New password'}
              </label>
              <input
                type="password"
                value={form.new_password}
                onChange={(e) => setForm((f) => ({ ...f, new_password: e.target.value }))}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                placeholder={t('new_password_placeholder') || 'Leave blank to keep current'}
                autoComplete="new-password"
              />
              <p className="text-xs text-gray-500 mt-1">{t('leave_blank_password')}</p>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">
                {t('confirm_new_password') || 'Confirm new password'}
              </label>
              <input
                type="password"
                value={form.confirm_password}
                onChange={(e) => setForm((f) => ({ ...f, confirm_password: e.target.value }))}
                className="w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500"
                placeholder={t('confirm_password')}
                autoComplete="new-password"
              />
            </div>
            <div className="pt-2">
              <button
                type="submit"
                disabled={saving}
                className="px-6 py-3 bg-primary-600 text-white rounded-xl hover:bg-primary-700 transition-colors disabled:opacity-50 font-medium"
              >
                {saving ? t('saving') : (t('save_changes') || 'Save Changes')}
              </button>
            </div>
          </form>
        </motion.div>
      </div>
    </div>
  )
}

export default Profile
