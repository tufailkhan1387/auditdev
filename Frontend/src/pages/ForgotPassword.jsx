import { useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { motion } from 'framer-motion'
import toast from 'react-hot-toast'
import api from '../services/api'

const OTP_LENGTH = 6
const emptyOtp = () => Array(OTP_LENGTH).fill('')
const emptyForm = { identifier: '', new_password: '', confirm_password: '' }

// Forgot password: 1) email / username -> OTP sent by email, 2) OTP + new password
const ForgotPassword = () => {
  const navigate = useNavigate()
  const [step, setStep] = useState(1) // 1: request OTP, 2: enter OTP + new password
  const [form, setForm] = useState(emptyForm)
  const [otp, setOtp] = useState(emptyOtp)
  const [submitting, setSubmitting] = useState(false)
  const [demoOtpEnabled, setDemoOtpEnabled] = useState(false)
  const otpRefs = useRef([])

  const identifierPayload = () => {
    const value = form.identifier.trim()
    return value.includes('@') ? { email: value } : { username: value }
  }

  const requestOtp = async () => {
    const res = await api.post('/auth/forgot-password/request', identifierPayload())
    setDemoOtpEnabled(Boolean(res.data?.demo_otp_enabled))
    toast.success(res.data?.message || 'If the account exists, an OTP has been sent to its email address.')
  }

  const handleRequest = async (e) => {
    e.preventDefault()
    try {
      setSubmitting(true)
      await requestOtp()
      setOtp(emptyOtp())
      setStep(2)
    } catch (err) {
      console.error(err)
      toast.error(err.response?.data?.error || 'Failed to send OTP')
    } finally {
      setSubmitting(false)
    }
  }

  const handleResend = async () => {
    try {
      setSubmitting(true)
      await requestOtp()
      setOtp(emptyOtp())
      otpRefs.current[0]?.focus()
    } catch (err) {
      console.error(err)
      toast.error(err.response?.data?.error || 'Failed to send OTP')
    } finally {
      setSubmitting(false)
    }
  }

  const focusOtp = (index) => {
    const el = otpRefs.current[Math.max(0, Math.min(OTP_LENGTH - 1, index))]
    if (el) {
      el.focus()
      el.select()
    }
  }

  // Fill the boxes from `index` with the given digits (typing one digit, or pasting the code)
  const fillOtp = (index, digits) => {
    if (!digits) return
    const next = [...otp]
    let i = index
    for (const d of digits) {
      if (i >= OTP_LENGTH) break
      next[i++] = d
    }
    setOtp(next)
    focusOtp(i >= OTP_LENGTH ? OTP_LENGTH - 1 : i)
  }

  const handleOtpChange = (index, e) => {
    const digits = e.target.value.replace(/\D/g, '')
    if (!digits) {
      const next = [...otp]
      next[index] = ''
      setOtp(next)
      return
    }
    // Typing over a filled box keeps only the new digit; several digits at once (autofill) fill the next boxes
    const typed = otp[index] && digits.length > 1 ? digits.replace(otp[index], '') : digits
    fillOtp(index, typed.slice(0, OTP_LENGTH))
  }

  const handleOtpKeyDown = (index, e) => {
    if (e.key === 'Backspace' && !otp[index] && index > 0) {
      e.preventDefault()
      const next = [...otp]
      next[index - 1] = ''
      setOtp(next)
      focusOtp(index - 1)
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      focusOtp(index - 1)
    } else if (e.key === 'ArrowRight') {
      e.preventDefault()
      focusOtp(index + 1)
    }
  }

  const handleOtpPaste = (index, e) => {
    const digits = (e.clipboardData?.getData('text') || '').replace(/\D/g, '')
    if (!digits) return
    e.preventDefault()
    fillOtp(index, digits.slice(0, OTP_LENGTH))
  }

  const handleConfirm = async (e) => {
    e.preventDefault()
    const code = otp.join('')
    if (!/^\d{6}$/.test(code)) {
      return toast.error('Enter the 6-digit OTP')
    }
    if (form.new_password.length < 6) {
      return toast.error('Password must be at least 6 characters')
    }
    if (form.new_password !== form.confirm_password) {
      return toast.error('Passwords do not match')
    }
    try {
      setSubmitting(true)
      await api.post('/auth/forgot-password/confirm', {
        ...identifierPayload(),
        otp: code,
        new_password: form.new_password
      })
      toast.success('Password reset successfully. You can now log in.')
      setForm(emptyForm)
      setOtp(emptyOtp())
      setStep(1)
      navigate('/login')
    } catch (err) {
      console.error(err)
      toast.error(err.response?.data?.error || 'Failed to reset password')
    } finally {
      setSubmitting(false)
    }
  }

  const inputClass =
    'w-full px-4 py-2 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500'
  const primaryButton =
    'w-full px-4 py-2 bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors disabled:opacity-50'

  return (
    <div className="flex items-center justify-center min-h-[70vh] px-4">
      <motion.div
        key={step}
        initial={{ opacity: 0, y: 20 }}
        animate={{ opacity: 1, y: 0 }}
        className="bg-white p-6 rounded-2xl shadow-lg w-full max-w-md"
      >
        <h1 className="text-2xl font-bold text-gray-800">
          {step === 1 ? 'Forgot Password' : 'Enter verification code'}
        </h1>
        <p className="text-sm text-gray-500 mt-1 mb-5">
          {step === 1 ? (
            'Enter your email or username. We will email you a 6-digit code.'
          ) : (
            <>
              We sent a 6-digit code to{' '}
              <span className="font-semibold text-gray-800 break-all">{form.identifier}</span>
            </>
          )}
        </p>

        {step === 1 ? (
          <form onSubmit={handleRequest} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Email or Username</label>
              <input
                type="text"
                required
                autoFocus
                autoComplete="username"
                value={form.identifier}
                onChange={(e) => setForm({ ...form, identifier: e.target.value })}
                className={inputClass}
                placeholder="you@example.com"
              />
            </div>
            <button type="submit" disabled={submitting} className={primaryButton}>
              {submitting ? 'Sending...' : 'Send OTP'}
            </button>
            <button
              type="button"
              onClick={() => navigate('/login')}
              className="w-full text-sm text-primary-600 hover:text-primary-700"
            >
              Back to login
            </button>
          </form>
        ) : (
          <form onSubmit={handleConfirm} className="space-y-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">OTP code</label>
              <div className="flex justify-between gap-2">
                {otp.map((digit, i) => (
                  <input
                    key={i}
                    ref={(el) => {
                      otpRefs.current[i] = el
                    }}
                    type="text"
                    inputMode="numeric"
                    autoComplete={i === 0 ? 'one-time-code' : 'off'}
                    autoFocus={i === 0}
                    maxLength={OTP_LENGTH}
                    aria-label={`OTP digit ${i + 1}`}
                    value={digit}
                    onChange={(e) => handleOtpChange(i, e)}
                    onKeyDown={(e) => handleOtpKeyDown(i, e)}
                    onPaste={(e) => handleOtpPaste(i, e)}
                    onFocus={(e) => e.target.select()}
                    className="flex-1 min-w-0 max-w-[3.25rem] h-12 sm:h-14 text-center text-xl font-semibold text-gray-800 border border-gray-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-primary-500 focus:border-primary-500"
                  />
                ))}
              </div>
              <div className="flex items-center justify-between mt-2 text-xs">
                <span className="text-gray-500">
                  {demoOtpEnabled ? "Didn't get the email? You can use the demo OTP." : "Didn't get the email?"}
                </span>
                <button
                  type="button"
                  onClick={handleResend}
                  disabled={submitting}
                  className="font-medium text-primary-600 hover:text-primary-700 disabled:opacity-50"
                >
                  Resend OTP
                </button>
              </div>
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">New Password</label>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={form.new_password}
                onChange={(e) => setForm({ ...form, new_password: e.target.value })}
                className={inputClass}
                placeholder="At least 6 characters"
                minLength={6}
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 mb-2">Confirm Password</label>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={form.confirm_password}
                onChange={(e) => setForm({ ...form, confirm_password: e.target.value })}
                className={inputClass}
                placeholder="Repeat the new password"
                minLength={6}
              />
            </div>
            <button type="submit" disabled={submitting} className={primaryButton}>
              {submitting ? 'Resetting...' : 'Reset Password'}
            </button>
            <button
              type="button"
              onClick={() => setStep(1)}
              className="w-full text-sm text-primary-600 hover:text-primary-700"
            >
              Change email / username
            </button>
          </form>
        )}
      </motion.div>
    </div>
  )
}

export default ForgotPassword
