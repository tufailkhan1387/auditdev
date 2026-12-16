import { motion } from 'framer-motion'
import { ShieldAlert } from 'lucide-react'
import { Link } from 'react-router-dom'
import { usePermissions } from '../hooks/usePermissions'

const MODULES = [
  { path: '/dashboard', permission: 'dashboard', label: 'Dashboard' },
  { path: '/categories', permission: 'categories', label: 'Categories' },
  { path: '/subcategories', permission: 'subcategories', label: 'Subcategories' },
  { path: '/staff', permission: 'staff', label: 'Staff' },
  { path: '/tasks', permission: 'tasks', label: 'Tasks' },
  { path: '/auditing', permission: 'auditing', label: 'Auditing' },
  { path: '/level-management', permission: 'level_management', label: 'Level Management' },
  { path: '/users', permission: 'users', label: 'User Management' },
  { path: '/reports', permission: 'reports', label: 'Reports' }
]

const Forbidden = () => {
  const { canView } = usePermissions()
  const firstAllowed = MODULES.find(m => canView(m.permission))

  return (
    <div className="flex items-center justify-center min-h-[60vh]">
      <motion.div
        initial={{ opacity: 0, y: 10 }}
        animate={{ opacity: 1, y: 0 }}
        className="bg-white p-8 rounded-2xl shadow-lg max-w-lg w-full text-center"
      >
        <div className="mx-auto w-16 h-16 bg-red-50 text-red-600 rounded-full flex items-center justify-center mb-4">
          <ShieldAlert className="w-8 h-8" />
        </div>
        <h1 className="text-2xl font-bold text-gray-900 mb-2">403 - Unauthorized</h1>
        <p className="text-gray-600 mb-6">
          You don't have permission to access this page.
        </p>
        <Link
          to={firstAllowed?.path || '/profile'}
          className="inline-block px-5 py-2 rounded-lg bg-primary-600 text-white hover:bg-primary-700"
        >
          Go to {firstAllowed?.label || 'Profile'}
        </Link>
      </motion.div>
    </div>
  )
}

export default Forbidden
