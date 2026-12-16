import { motion } from 'framer-motion'

/**
 * Card container with optional hover and animation
 */
export default function Card({
  children,
  className = '',
  hover = false,
  animate = true,
  delay = 0,
  ...props
}) {
  const Wrapper = animate ? motion.div : 'div'
  const base = 'bg-white rounded-2xl shadow-card border border-slate-100 overflow-hidden'
  const hoverClass = hover ? 'transition-shadow duration-200 hover:shadow-card-hover' : ''
  return (
    <Wrapper
      initial={animate ? { opacity: 0, y: 12 } : undefined}
      animate={animate ? { opacity: 1, y: 0 } : undefined}
      transition={animate ? { duration: 0.3, delay } : undefined}
      className={`${base} ${hoverClass} ${className}`}
      {...props}
    >
      {children}
    </Wrapper>
  )
}

export function CardHeader({ title, subtitle, action, className = '' }) {
  return (
    <div className={`px-6 py-4 border-b border-slate-100 ${className}`}>
      <div className="flex items-center justify-between gap-4">
        <div>
          <h2 className="text-lg font-semibold text-slate-800">{title}</h2>
          {subtitle && <p className="text-sm text-slate-500 mt-0.5">{subtitle}</p>}
        </div>
        {action && <div className="flex-shrink-0">{action}</div>}
      </div>
    </div>
  )
}

export function CardBody({ children, className = '' }) {
  return <div className={`px-6 py-4 ${className}`}>{children}</div>
}
