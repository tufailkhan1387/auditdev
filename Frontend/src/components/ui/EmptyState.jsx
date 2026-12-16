import { motion } from 'framer-motion'
import { FileQuestion } from 'lucide-react'

/**
 * Shown when there is no data; optional action (e.g. "Add first item")
 */
export default function EmptyState({ message, description, action, icon: Icon = FileQuestion, className = '' }) {
  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      className={`flex flex-col items-center justify-center py-16 px-6 text-center bg-slate-50/80 rounded-2xl border border-slate-100 ${className}`}
    >
      <div className="w-14 h-14 rounded-2xl bg-slate-200/80 flex items-center justify-center mb-4">
        {Icon && <Icon className="w-7 h-7 text-slate-500" />}
      </div>
      <p className="text-slate-700 font-medium">{message}</p>
      {description && <p className="text-sm text-slate-500 mt-1 max-w-sm">{description}</p>}
      {action && <div className="mt-5">{action}</div>}
    </motion.div>
  )
}
