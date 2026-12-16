import { useEffect, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { motion, AnimatePresence } from 'framer-motion'
import Sidebar from './Sidebar'
import Header from './Header'

const Layout = ({ children }) => {
  const [sidebarOpen, setSidebarOpen] = useState(window.innerWidth >= 1024)
  const [authChecked, setAuthChecked] = useState(false)
  const [isAuthed, setIsAuthed] = useState(false)
  const location = useLocation()
  const navigate = useNavigate()
  const pathname = location.pathname
  const isPublic = pathname === '/login' || pathname === '/forgot-password'
  const hideChrome = isPublic

  // Close sidebar on navigation on mobile
  useEffect(() => {
    if (window.innerWidth < 1024) {
      setSidebarOpen(false)
    }
  }, [pathname])

  // Handle window resize
  useEffect(() => {
    const handleResize = () => {
      if (window.innerWidth >= 1024) {
        setSidebarOpen(true)
      } else {
        setSidebarOpen(false)
      }
    }
    window.addEventListener('resize', handleResize)
    return () => window.removeEventListener('resize', handleResize)
  }, [])

  useEffect(() => {
    let cancelled = false
    async function checkAuth() {
      if (isPublic) {
        setIsAuthed(false)
        setAuthChecked(true)
        return
      }
      const token = localStorage.getItem('token')
      if (token) {
        if (!cancelled) {
          setIsAuthed(true)
          setAuthChecked(true)
        }
        return
      }
      try {
        const res = await fetch('/api/auth/me', { credentials: 'include' })
        if (!cancelled) {
          setIsAuthed(res.status === 200)
          setAuthChecked(true)
          if (res.status !== 200) navigate('/login', { replace: true })
        }
      } catch {
        if (!cancelled) {
          setIsAuthed(false)
          setAuthChecked(true)
          navigate('/login', { replace: true })
        }
      }
    }
    checkAuth()
    return () => { cancelled = true }
  }, [pathname, isPublic, navigate])

  return (
    <div className="flex h-screen bg-slate-50 overflow-hidden">
      {!hideChrome && isAuthed && authChecked && (
        <>
          <AnimatePresence>
            {sidebarOpen && window.innerWidth < 1024 && (
              <motion.div
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                onClick={() => setSidebarOpen(false)}
                className="fixed inset-0 bg-slate-900/50 backdrop-blur-sm z-[20] lg:hidden"
              />
            )}
          </AnimatePresence>
          <Sidebar isOpen={sidebarOpen} setIsOpen={setSidebarOpen} />
        </>
      )}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {!hideChrome && isAuthed && authChecked && (
          <Header toggleSidebar={() => setSidebarOpen(!sidebarOpen)} />
        )}
        <main
          className={
            hideChrome
              ? 'flex-1 overflow-y-auto bg-slate-50'
              : 'flex-1 overflow-y-auto bg-slate-50/80'
          }
        >
          <div className={hideChrome ? '' : 'page-container pt-4 pb-6 px-4 sm:px-6 lg:px-8'}>
            {isPublic ? children : authChecked && isAuthed ? children : null}
          </div>
        </main>
      </div>
    </div>

  )
}

export default Layout
