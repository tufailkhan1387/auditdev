const express = require('express')
const router = express.Router()
const auth = require('../middleware/authMiddleware')
const { showProfile } = require('../controllers/profileController')
const { logout } = require('../controllers/authController')

router.get('/profile', auth, showProfile)
router.post('/logout', auth, logout)

module.exports = router

