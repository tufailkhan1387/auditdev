const express = require('express')
const router = express.Router()
const { getLogin, postLogin, getForgot, postForgot, getReset, postReset, validators, getProfile, postLogout } = require('../controllers/webAuthController')
const authMiddleware = require('../middleware/authMiddleware')
const guestMiddleware = require('../middleware/guestMiddleware')

// Public auth pages are guest-only: redirect authenticated users to /profile
router.get('/login', guestMiddleware, getLogin)
router.post('/login', validators.login, postLogin)

router.get('/forgot-password', guestMiddleware, getForgot)
router.post('/forgot-password', validators.forgot, postForgot)

router.get('/reset-password/:token', guestMiddleware, getReset)
router.post('/reset-password/:token', validators.reset, postReset)

// Protected pages require auth
router.get('/profile', authMiddleware, getProfile)
router.post('/logout', authMiddleware, postLogout)

module.exports = router

