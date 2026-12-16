const express = require('express')
const router = express.Router()
const { showLogin, showForgot, showReset, login, forgot, reset, validators } = require('../controllers/authController')
const guest = require('../middleware/guestMiddleware')

router.get('/login', guest, showLogin)
router.post('/login', guest, validators.login, login)

router.get('/forgot-password', guest, showForgot)
router.post('/forgot-password', guest, validators.forgot, forgot)

router.get('/reset-password/:token', guest, showReset)
router.post('/reset-password/:token', guest, validators.reset, reset)

module.exports = router

