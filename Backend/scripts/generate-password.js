const bcrypt = require('bcryptjs')

const password = process.argv[2] || 'admin123'

bcrypt.hash(password, 10).then(hash => {
  console.log(`Password: ${password}`)
  console.log(`Hash: ${hash}`)
  console.log('\nUse this hash in your seed.sql file or when creating users via API')
}).catch(err => {
  console.error('Error generating hash:', err)
})

