import { NavLink } from 'react-router-dom'
import { motion } from 'framer-motion'
import { useI18n } from '../i18n.jsx'
import { usePermissions } from '../hooks/usePermissions'
import {
  LayoutDashboard,
  FolderTree,
  Users,
  ClipboardList,
  FileCheck,
  Gift,
  UserCog,
  Building2,
  FileText,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  Layers,
  TrendingUp,
  Store,
  Menu
} from 'lucide-react'

const makeMenu = (t) => ([
  { path: '/dashboard', icon: LayoutDashboard, label: t('dashboard'), group: 'overview' },
  { path: '/shops', icon: Store, label: t('shops'), group: 'setup' },
  { path: '/categories', icon: FolderTree, label: t('categories'), group: 'setup' },
  { path: '/subcategories', icon: Layers, label: t('subcategories'), group: 'setup' },
  { path: '/staff', icon: Users, label: t('staff'), group: 'people' },
  { path: '/tasks', icon: ClipboardList, label: t('tasks'), group: 'setup' },
  { path: '/auditing', icon: FileCheck, label: t('auditing'), group: 'operations' },
  { path: '/level-management', icon: TrendingUp, label: t('roles_levels_title'), group: 'setup' },
  { path: '/users', icon: UserCog, label: t('users'), group: 'admin' },
  { path: '/branches', icon: Building2, label: t('branches'), group: 'admin' },
  { path: '/reports', icon: FileText, label: t('reports'), group: 'operations' },
  // Hidden from sidebar
  // { path: '/auditing-report', icon: FileText, label: t('auditing_report') || 'Auditing Report', group: 'operations' },
  { path: '/staff-auditing-report', icon: TrendingUp, label: t('staff_auditing_report') || 'Staff Auditing Report', group: 'operations' },
  { path: '/manager-reports', icon: BarChart3, label: t('manager_reports') || 'Manager Reports', group: 'operations' },
])

const groupLabels = (t) => ({
  overview: t('overview') || 'Overview',
  setup: t('setup') || 'Setup',
  people: t('staff') || 'People',
  operations: t('operations') || 'Operations',
  admin: t('admin') || 'Admin',
})

const Sidebar = ({ isOpen, setIsOpen }) => {
  const { t } = useI18n()
  // Determine role from local storage or token (saved at login/profile)
  const userRaw = typeof window !== 'undefined' ? localStorage.getItem('user') : null
  const token = typeof window !== 'undefined' ? localStorage.getItem('token') : null

  let roleName = ''
  let roleId = undefined
  let permissions = undefined
  let branchName = ''
  let userName = ''
  try {
    if (userRaw) {
      const parsed = JSON.parse(userRaw)
      roleName = (parsed.role || parsed.role_name || parsed.roleName || parsed.name || '') || ''
      roleId = parsed.role_id ?? parsed.roleId
      permissions = parsed.permissions ?? parsed.role_permissions ?? parsed.role?.permissions
      branchName =
        (parsed.branchName ||
          parsed.branch_name ||
          parsed.branch?.name ||
          parsed.branch?.branch_name ||
          '') || ''
      userName = (parsed.username || parsed.userName || parsed.name || '') || ''
    }
  } catch {
    // ignore malformed local storage
  }
  // Fallback: try decode JWT payload for role fields
  if (token) {
    try {
      const parts = token.split('.')
      if (parts.length === 3) {
        const payload = JSON.parse(atob(parts[1].replace(/-/g, '+').replace(/_/g, '/')))
        if (!roleName || roleName.length === 0) {
          roleName = (payload.role || payload.role_name || payload.roleName || payload.name || roleName || '') || ''
        }
        roleId = payload.role_id ?? payload.roleId ?? roleId
        permissions = permissions ?? payload.permissions ?? payload.role_permissions
        branchName =
          branchName ||
          (payload.branchName ||
            payload.branch_name ||
            payload.branch?.name ||
            payload.branch?.branch_name ||
            '')
        if (!userName && (payload.username || payload.userName)) {
          userName = payload.username || payload.userName || ''
        }
      }
    } catch {
      // ignore bad token
    }
  }
  const normalizeRole = (value) =>
    String(value ?? '')
      .trim()
      .toLowerCase()
      .replace(/[_-]+/g, ' ')
      .replace(/\s+/g, ' ')

  const normalized = normalizeRole(roleName)

  // IMPORTANT: Only superadmin can see Branches (robust: Number(roleId) so "1" from API works)
  const isSuperAdmin = Number(roleId) === 1 || normalized === 'superadmin' || normalized === 'super admin'
  const isBranchUser = normalized.includes('branch')
  const normalizedBranchName = String(branchName ?? '').trim()

  // Get permissions hook (only call once)
  const { canView, isSuperAdmin: isSuperAdminFromPerms, roleId: permRoleId } = usePermissions()

  // Combine Super Admin checks - if any check is true, user is Super Admin
  const isSuperAdminUser = isSuperAdmin || isSuperAdminFromPerms || permRoleId === 1

  // Map menu items to their module names for permission checking
  const menuModuleMap = {
    '/dashboard': 'dashboard',
    '/shops': 'categories',
    '/categories': 'categories',
    '/subcategories': 'subcategories',
    '/staff': 'staff',
    '/tasks': 'tasks',
    '/auditing': 'auditing',
    '/level-management': 'level_management',
    '/users': 'users',
    '/branches': 'branches',
    '/reports': 'reports',
    '/auditing-report': 'reports',
    '/staff-auditing-report': 'reports',
    '/manager-reports': 'reports',
    '/additional-reports': 'reports'
  }

  const isStaffUser = !isSuperAdminUser && normalized.includes('staff')

  // Filter menu items based on permissions
  const menuItems = makeMenu(t).filter(item => {
    // Super Admin can see all menu items
    if (isSuperAdminUser) {
      return true
    }

    // Staff logins only get the main Reports tab
    if (isStaffUser && (item.path === '/staff-auditing-report' || item.path === '/manager-reports')) {
      return false
    }

    // Dashboard visibility is controlled by permissions (like other modules)
    if (item.path === '/dashboard') {
      return canView('dashboard')
    }

    // Branches module should NOT be visible to branch users; only super admin can see it
    if (item.path === '/branches') {
      return false // Already handled above, but keep for safety
    }

    // Check view permission for other modules
    const module = menuModuleMap[item.path]
    if (module) {
      return canView(module)
    }

    return true // Allow if no module mapping (shouldn't happen)
  })
  const groups = { overview: [], setup: [], people: [], operations: [], admin: [] }
  menuItems.forEach((item) => {
    const g = item.group || 'operations'
    if (groups[g]) groups[g].push(item)
  })
  const groupOrder = ['overview', 'setup', 'people', 'operations', 'admin']
  const labels = groupLabels(t)

  return (
    <motion.aside
      initial={false}
      animate={{ 
        width: isOpen ? '260px' : (window.innerWidth < 1024 ? '0px' : '72px'),
        x: isOpen || window.innerWidth >= 1024 ? 0 : -260
      }}
      transition={{ type: 'spring', damping: 25, stiffness: 200 }}
      className={`bg-slate-900 text-white shadow-xl fixed inset-y-0 left-0 z-30 lg:relative lg:translate-x-0 ${
        !isOpen && window.innerWidth < 1024 ? 'pointer-events-none' : ''
      }`}
    >
      <div className="h-full flex flex-col w-[260px] lg:w-auto">
        {/* Logo */}
        <div className="h-16 flex items-center justify-between px-4 border-b border-slate-700/50">
          {(isOpen || window.innerWidth >= 1024) ? (
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-9 h-9 rounded-lg bg-indigo-500 flex items-center justify-center flex-shrink-0">
                <Building2 className="w-5 h-5 text-white" />
              </div>
              <div className="min-w-0">
                <p className="font-semibold text-slate-100 truncate">{t('app_title')}</p>
                <p className="text-xs text-slate-400 truncate">{t('hr_management')}</p>
              </div>
            </div>
          ) : (
            <div className="w-9 h-9 rounded-lg bg-indigo-500 flex items-center justify-center mx-auto">
              <Building2 className="w-5 h-5 text-white" />
            </div>
          )}
          
          <button
            type="button"
            onClick={() => setIsOpen(!isOpen)}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-slate-700/50 transition-colors"
            aria-label={isOpen ? 'Collapse sidebar' : 'Expand sidebar'}
          >
            {isOpen ? <ChevronLeft className="w-5 h-5" /> : <ChevronRight className="w-5 h-5 lg:block hidden" />}
            {!isOpen && <Menu className="w-5 h-5 lg:hidden" />}
          </button>
        </div>

        {/* Navigation by group */}
        <nav className="flex-1 overflow-y-auto py-3 px-2 custom-scrollbar">
          {groupOrder.map((groupKey) => {
            const items = groups[groupKey] || []
            if (items.length === 0) return null
            return (
              <div key={groupKey} className="mb-4">
                {(isOpen || window.innerWidth < 1024) && (
                  <p className="px-3 mb-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                    {labels[groupKey]}
                  </p>
                )}
                <div className="space-y-0.5">
                  {items.map((item) => {
                    const Icon = item.icon
                    const isVisible = isOpen || window.innerWidth < 1024
                    return (
                      <NavLink
                        key={item.path}
                        to={item.path}
                        title={!isVisible ? item.label : ''}
                        className={({ isActive }) =>
                          `flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors ${isActive
                            ? 'bg-indigo-600 text-white shadow-lg shadow-indigo-900/20'
                            : 'text-slate-300 hover:bg-slate-800 hover:text-white'
                          }`
                        }
                      >
                        <Icon className="w-5 h-5 flex-shrink-0 opacity-90" />
                        {isVisible && <span className="truncate">{item.label}</span>}
                      </NavLink>
                    )
                  })}
                </div>
              </div>
            )
          })}
        </nav>

        {/* Footer */}
        {(isOpen || window.innerWidth < 1024) && userName && (
          <div className="p-3 border-t border-slate-700/50 bg-slate-900/50">
            <div className="flex items-center gap-3 px-2">
              <div className="w-8 h-8 rounded-full bg-slate-700 flex items-center justify-center text-[10px] font-bold text-slate-300">
                {userName.substring(0, 2).toUpperCase()}
              </div>
              <div className="min-w-0">
                <p className="text-xs font-medium text-slate-100 truncate" title={userName}>{userName}</p>
                <p className="text-[10px] text-slate-500 truncate">{roleName}</p>
              </div>
            </div>
          </div>
        )}
      </div>
    </motion.aside>

  )
}

export default Sidebar

