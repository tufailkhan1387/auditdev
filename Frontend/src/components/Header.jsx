import { Languages, User, LogOut, Menu } from 'lucide-react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useI18n } from '../i18n.jsx'
import { useEffect, useState } from 'react'

const pathToLabel = {
  '/dashboard': 'dashboard',
  '/categories': 'categories',
  '/subcategories': 'subcategories',
  '/staff': 'staff',
  '/tasks': 'tasks',
  '/auditing': 'auditing',
  '/level-management': 'level',
  '/users': 'users',
  '/branches': 'branches',
  '/reports': 'reports',
  '/auditing-report': 'auditing_report',
  '/profile': 'profile',
}

const Header = ({ toggleSidebar }) => {
  const { t, lang, setLang } = useI18n()
  const [openMenu, setOpenMenu] = useState(false)
  const navigate = useNavigate()
  const location = useLocation()
  const [tick, setTick] = useState(0)
  const pathname = location.pathname
  const pageLabel = pathToLabel[pathname] ? t(pathToLabel[pathname]) : pathname.replace(/^\//, '') || t('dashboard')

  // Re-render header when user profile is updated (same-tab) or when window regains focus
  useEffect(() => {
    const onUpdate = () => setTick((v) => v + 1)
    const onFocus = () => setTick((v) => v + 1)
    window.addEventListener('user-updated', onUpdate)
    window.addEventListener('focus', onFocus)
    return () => {
      window.removeEventListener('user-updated', onUpdate)
      window.removeEventListener('focus', onFocus)
    }
  }, [])

  // Read current user (set at login)
  let displayName = ''
  let roleLabel = ''
  let initials = 'U'
  let avatarUrl = null
  try {
    const raw = typeof window !== 'undefined' ? localStorage.getItem('user') : null
    if (raw) {
      const u = JSON.parse(raw)
      // Prefer explicit user-facing name fields
      displayName =
        u.name ||
        u.fullName ||
        u.username ||
        (u.email && String(u.email).split('@')[0]) ||
        ''
      roleLabel = u.role || u.role_name || u.roleName || ''
      avatarUrl = u.avatar_url || null
      if (displayName && typeof displayName === 'string') {
        const parts = displayName.trim().split(/\s+/)
        if (parts.length >= 2) {
          initials = (parts[0][0] + parts[1][0]).toUpperCase()
        } else {
          initials = displayName.slice(0, 2).toUpperCase()
        }
      }
    }
    // Fallback to token payload if needed
    if (!displayName) {
      const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null
      if (token && token.split('.').length === 3) {
        const payload = JSON.parse(atob(token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/')))
        displayName =
          payload.name ||
          payload.username ||
          (payload.email && String(payload.email).split('@')[0]) ||
          ''
        roleLabel = roleLabel || payload.role || ''
        if (displayName) {
          initials = displayName.slice(0, 2).toUpperCase()
        }
      }
    }
  } catch {
    // ignore parse issues
  }
  // Reasonable fallbacks
  if (!displayName) displayName = t('super_admin')
  if (!roleLabel) roleLabel = t('administrator')

  const onLogout = () => {
    localStorage.removeItem('token')
    localStorage.removeItem('user')
    window.dispatchEvent(new Event('auth-change'))
    navigate('/login')
  }
  return (
    <header className="h-16 bg-white border-b border-slate-200 flex items-center justify-between px-4 sm:px-6 flex-shrink-0">
      <div className="flex items-center gap-4 min-w-0">
        <button
          type="button"
          onClick={toggleSidebar}
          className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 hover:text-slate-700 lg:hidden"
          aria-label="Toggle menu"
        >
          <Menu className="w-5 h-5" />
        </button>
        <div className="hidden sm:block">
          <p className="text-xs text-slate-500 uppercase tracking-wider">{pageLabel}</p>
        </div>
      </div>

      <div className="flex items-center gap-2 sm:gap-3 relative">
        <button
          type="button"
          onClick={() => setLang(lang === 'en' ? 'fr' : 'en')}
          className="flex items-center gap-1.5 px-2.5 py-2 rounded-lg text-slate-600 hover:bg-slate-100 text-sm font-medium transition-colors"
          title="Toggle language"
        >
          <Languages className="w-4 h-4" />
          <span className="hidden xs:inline">{lang.toUpperCase()}</span>
        </button>
        <button
          type="button"
          onClick={() => setOpenMenu((v) => !v)}
          className="flex items-center gap-3 pl-3 border-l border-slate-200 hover:bg-slate-50 rounded-lg py-1.5 pr-2 transition-colors"
        >
          {avatarUrl ? (
            <img src={avatarUrl} alt="" className="w-9 h-9 rounded-full object-cover border border-slate-200" />
          ) : (
            <div className="w-9 h-9 rounded-full bg-indigo-500 flex items-center justify-center text-white text-sm font-semibold">
              {initials}
            </div>
          )}
          <div className="hidden md:block text-left">
            <p className="text-sm font-medium text-slate-800 truncate max-w-[120px]">{displayName}</p>
            <p className="text-xs text-slate-500 truncate max-w-[120px]">{roleLabel}</p>
          </div>
        </button>

        {openMenu && (
          <>
            <div className="fixed inset-0 z-40" aria-hidden onClick={() => setOpenMenu(false)} />
            <div className="absolute right-0 top-full mt-1 bg-white rounded-xl shadow-lg border border-slate-200 w-52 py-1 z-50">
              <button
                type="button"
                onClick={() => { setOpenMenu(false); navigate('/profile') }}
                className="w-full text-left px-4 py-2.5 text-sm text-slate-700 hover:bg-slate-50 flex items-center gap-2"
              >
                <User className="w-4 h-4 text-slate-500" />
                {t('profile')}
              </button>
              <button
                type="button"
                onClick={onLogout}
                className="w-full text-left px-4 py-2.5 text-sm text-red-600 hover:bg-red-50 flex items-center gap-2"
              >
                <LogOut className="w-4 h-4" />
                {t('logout')}
              </button>
            </div>
          </>
        )}
      </div>
    </header>
  )
}

export default Header

