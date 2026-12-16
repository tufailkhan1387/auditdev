const nodemailer = require('nodemailer')

/**
 * Sends an email through the SMTP server set in .env:
 *   SMTP_HOST, SMTP_PORT (default 587), SMTP_SECURE (true for port 465),
 *   SMTP_USER, SMTP_PASS, SMTP_FROM (default SMTP_USER)
 * Returns { sent: true } or { sent: false, error } — never throws, so callers can fall back.
 */
let transporter = null

function getTransporter() {
  if (!process.env.SMTP_HOST) return null
  if (!transporter) {
    const port = Number(process.env.SMTP_PORT) || 587
    transporter = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port,
      secure: String(process.env.SMTP_SECURE || '').toLowerCase() === 'true' || port === 465,
      auth: process.env.SMTP_USER
        ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS || '' }
        : undefined
    })
  }
  return transporter
}

async function sendMail({ to, subject, text, html }) {
  const t = getTransporter()
  if (!t) return { sent: false, error: 'SMTP is not configured (SMTP_HOST missing in .env)' }
  try {
    await t.sendMail({
      from: process.env.SMTP_FROM || process.env.SMTP_USER,
      to,
      subject,
      text,
      html
    })
    return { sent: true }
  } catch (err) {
    return { sent: false, error: err.message }
  }
}

module.exports = { sendMail }
