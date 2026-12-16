const express = require('express')
const router = express.Router()
const auth = require('../middleware/authMiddleware')
const role = require('../middleware/roleMiddleware')
const { list, create, validators } = require('../controllers/branchController')

router.get('/branches', auth, list)
router.post('/branches', auth, role, validators.create, create)

module.exports = router

