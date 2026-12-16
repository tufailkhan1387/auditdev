const fs = require('fs')
const path = require('path')
const readline = require('readline')

const rl = readline.createInterface({
  input: process.stdin,
  output: process.stdout
})

function question(query) {
  return new Promise(resolve => rl.question(query, resolve))
}

async function setup() {
  console.log('🚀 Employee Audit System - Backend Setup\n')
  console.log('This will help you configure your .env file.\n')

  const envPath = path.join(__dirname, '.env')
  const templatePath = path.join(__dirname, 'env.template')

  // Check if .env already exists
  if (fs.existsSync(envPath)) {
    const overwrite = await question('⚠️  .env file already exists. Overwrite? (y/n): ')
    if (overwrite.toLowerCase() !== 'y') {
      console.log('Setup cancelled.')
      rl.close()
      return
    }
  }

  // Read template
  let envContent = ''
  if (fs.existsSync(templatePath)) {
    envContent = fs.readFileSync(templatePath, 'utf8')
  } else {
    envContent = `PORT=5000
DB_HOST=localhost
DB_USER=root
DB_PASSWORD=
DB_NAME=employee_audit_db
JWT_SECRET=change_me_to_a_long_random_string`
  }

  // Get user input
  const dbHost = await question('Database Host [localhost]: ') || 'localhost'
  const dbUser = await question('Database User [root]: ') || 'root'
  const dbPassword = await question('Database Password: ')
  const dbName = await question('Database Name [employee_audit_db]: ') || 'employee_audit_db'
  const port = await question('Backend Port [5000]: ') || '5000'

  // Replace values
  envContent = envContent.replace(/DB_HOST=.*/, `DB_HOST=${dbHost}`)
  envContent = envContent.replace(/DB_USER=.*/, `DB_USER=${dbUser}`)
  envContent = envContent.replace(/DB_PASSWORD=.*/, `DB_PASSWORD=${dbPassword}`)
  envContent = envContent.replace(/DB_NAME=.*/, `DB_NAME=${dbName}`)
  envContent = envContent.replace(/PORT=.*/, `PORT=${port}`)

  // Write .env file
  fs.writeFileSync(envPath, envContent)

  console.log('\n✅ .env file created successfully!')
  console.log('\nNext steps:')
  console.log('1. Make sure your MySQL database is running')
  console.log('2. Run: npm start')
  console.log('3. Check for "✅ Database connected successfully" message\n')

  rl.close()
}

setup().catch(console.error)

