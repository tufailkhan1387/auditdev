// Comprehensive Test Script for All Modules
// Run this with: node test_all_modules.js
// Make sure backend is running on http://localhost:5000

const axios = require('axios');

const API_BASE = 'http://localhost:5000/api';
let testResults = {
  passed: 0,
  failed: 0,
  errors: []
};

// Helper function to test API endpoints
async function testEndpoint(name, method, url, data = null, expectedStatus = 200) {
  try {
    let response;
    if (method === 'GET') {
      response = await axios.get(`${API_BASE}${url}`);
    } else if (method === 'POST') {
      response = await axios.post(`${API_BASE}${url}`, data);
    } else if (method === 'PUT') {
      response = await axios.put(`${API_BASE}${url}`, data);
    } else if (method === 'DELETE') {
      response = await axios.delete(`${API_BASE}${url}`);
    }

    if (response.status === expectedStatus) {
      testResults.passed++;
      console.log(`✅ ${name} - PASSED`);
      return response.data;
    } else {
      testResults.failed++;
      testResults.errors.push(`${name}: Expected status ${expectedStatus}, got ${response.status}`);
      console.log(`❌ ${name} - FAILED (Status: ${response.status})`);
      return null;
    }
  } catch (error) {
    testResults.failed++;
    const errorMsg = error.response?.data?.error || error.message;
    testResults.errors.push(`${name}: ${errorMsg}`);
    console.log(`❌ ${name} - ERROR: ${errorMsg}`);
    return null;
  }
}

async function runAllTests() {
  console.log('🚀 Starting Comprehensive Module Tests...\n');
  console.log('='.repeat(60));

  // Test 1: Health Check
  console.log('\n📋 Testing Health Check...');
  await testEndpoint('Health Check', 'GET', '/health');

  // Test 2: Categories
  console.log('\n📋 Testing Categories Module...');
  const category1 = await testEndpoint('Create Category 1', 'POST', '/categories', {
    name: 'Quality Assurance',
    weight: 30,
    audit_points: 100
  }, 201);
  
  const category2 = await testEndpoint('Create Category 2', 'POST', '/categories', {
    name: 'Customer Service',
    weight: 25,
    audit_points: 80
  }, 201);

  await testEndpoint('Get All Categories', 'GET', '/categories');
  await testEndpoint('Get Total Weight', 'GET', '/categories/stats/total-weight');
  
  if (category1) {
    await testEndpoint('Update Category', 'PUT', `/categories/${category1.id}`, {
      name: 'Quality Assurance Updated',
      weight: 35,
      audit_points: 120
    });
  }

  // Test 3: Subcategories
  console.log('\n📋 Testing Subcategories Module...');
  if (category1) {
    const subcategory1 = await testEndpoint('Create Subcategory 1', 'POST', '/subcategories', {
      name: 'Code Review',
      category_id: category1.id
    }, 201);

    const subcategory2 = await testEndpoint('Create Subcategory 2', 'POST', '/subcategories', {
      name: 'Testing',
      category_id: category1.id
    }, 201);

    await testEndpoint('Get All Subcategories', 'GET', '/subcategories');
    await testEndpoint('Get Subcategories by Category', 'GET', `/subcategories/category/${category1.id}`);

    if (subcategory1) {
      await testEndpoint('Update Subcategory', 'PUT', `/subcategories/${subcategory1.id}`, {
        name: 'Code Review Updated',
        category_id: category1.id
      });
    }
  }

  // Test 4: Staff
  console.log('\n📋 Testing Staff Module...');
  const staff1 = await testEndpoint('Create Staff 1', 'POST', '/staff', {
    name: 'John Doe',
    designation: 'Senior Developer',
    phone: '+1234567890',
    address: '123 Main St',
    joining_date: '2023-01-15',
    current_level: 1
  }, 201);

  const staff2 = await testEndpoint('Create Staff 2', 'POST', '/staff', {
    name: 'Jane Smith',
    designation: 'Project Manager',
    phone: '+1234567891',
    joining_date: '2022-06-01',
    current_level: 2
  }, 201);

  await testEndpoint('Get All Staff', 'GET', '/staff');

  if (staff1) {
    await testEndpoint('Update Staff', 'PUT', `/staff/${staff1.id}`, {
      name: 'John Doe Updated',
      designation: 'Lead Developer',
      phone: '+1234567890',
      current_level: 3
    });
  }

  // Test 5: Tasks
  console.log('\n📋 Testing Tasks Module...');
  if (category1 && category2) {
    const subcategories = await axios.get(`${API_BASE}/subcategories`).catch(() => ({ data: [] }));
    if (subcategories.data && subcategories.data.length > 0) {
      const subcat = subcategories.data[0];
      const task1 = await testEndpoint('Create Task 1', 'POST', '/tasks', {
        category_id: category1.id,
        subcategory_id: subcat.id,
        level: 3,
        points: 50,
        task_details: 'Review code for quality and best practices'
      }, 201);

      const task2 = await testEndpoint('Create Task 2', 'POST', '/tasks', {
        category_id: category1.id,
        subcategory_id: subcat.id,
        level: 2,
        points: 30,
        task_details: 'Perform unit testing'
      }, 201);

      await testEndpoint('Get All Tasks', 'GET', '/tasks');

      if (task1) {
        await testEndpoint('Update Task', 'PUT', `/tasks/${task1.id}`, {
          category_id: category1.id,
          subcategory_id: subcat.id,
          level: 4,
          points: 75,
          task_details: 'Updated task details'
        });
      }
    }
  }

  // Test 6: Audits
  console.log('\n📋 Testing Audits Module...');
  if (staff1 && category1) {
    const subcategories = await axios.get(`${API_BASE}/subcategories`).catch(() => ({ data: [] }));
    const tasks = await axios.get(`${API_BASE}/tasks`).catch(() => ({ data: [] }));
    
    if (subcategories.data && subcategories.data.length > 0 && tasks.data && tasks.data.length > 0) {
      const subcat = subcategories.data[0];
      const task = tasks.data[0];
      
      const audit1 = await testEndpoint('Create Audit (Single Staff)', 'POST', '/audits', {
        staff_id: staff1.id,
        category_id: category1.id,
        subcategory_id: subcat.id,
        task_id: task.id,
        status: 'pending'
      }, 201);

      if (staff2) {
        await testEndpoint('Create Audit (Multiple Staff)', 'POST', '/audits', {
          staff_ids: [staff1.id, staff2.id],
          category_id: category1.id,
          subcategory_id: subcat.id,
          task_id: task.id,
          status: 'pending'
        }, 201);
      }

      await testEndpoint('Get All Audits', 'GET', '/audits');
      await testEndpoint('Get Audits with Filters', 'GET', '/audits?status=pending&category_id=' + category1.id);

      if (audit1) {
        await testEndpoint('Update Audit Status', 'PUT', `/audits/${audit1.id}`, {
          status: 'completed'
        });
      }
    }
  }

  // Test 7: Bonuses
  console.log('\n📋 Testing Bonuses Module...');
  const bonus1 = await testEndpoint('Create Bonus 1', 'POST', '/bonuses', {
    name: 'Bronze Bonus',
    points_required: 1000,
    reward: '$100 Gift Card'
  }, 201);

  const bonus2 = await testEndpoint('Create Bonus 2', 'POST', '/bonuses', {
    name: 'Silver Bonus',
    points_required: 2500,
    reward: '$250 Gift Card'
  }, 201);

  await testEndpoint('Get All Bonuses', 'GET', '/bonuses');
  await testEndpoint('Get Earned Bonuses', 'GET', '/bonuses/earned');
  await testEndpoint('Get Earned Bonuses with Filters', 'GET', '/bonuses/earned?level=1');

  if (bonus1) {
    await testEndpoint('Update Bonus', 'PUT', `/bonuses/${bonus1.id}`, {
      name: 'Bronze Bonus Updated',
      points_required: 1200,
      reward: '$120 Gift Card'
    });
  }

  // Test 8: Level Management
  console.log('\n📋 Testing Level Management Module...');
  await testEndpoint('Get All Level Settings', 'GET', '/level-management');
  await testEndpoint('Get Level Setting by ID', 'GET', '/level-management/1');
  await testEndpoint('Auto-Upgrade Staff Levels', 'POST', '/level-management/auto-upgrade');

  // Test 9: Branches
  console.log('\n📋 Testing Branches Module...');
  const branch1 = await testEndpoint('Create Branch 1', 'POST', '/branches', {
    name: 'Main Branch',
    address: '123 Main St, City',
    phone: '+1234567890',
    email: 'main@example.com'
  }, 201);

  const branch2 = await testEndpoint('Create Branch 2', 'POST', '/branches', {
    name: 'North Branch',
    address: '456 North Ave, City',
    phone: '+1234567891',
    email: 'north@example.com'
  }, 201);

  await testEndpoint('Get All Branches', 'GET', '/branches');

  if (branch1) {
    await testEndpoint('Update Branch', 'PUT', `/branches/${branch1.id}`, {
      name: 'Main Branch Updated',
      address: '123 Main St, Updated City',
      phone: '+1234567890',
      email: 'main@example.com'
    });
  }

  // Test 10: Dashboard
  console.log('\n📋 Testing Dashboard Module...');
  await testEndpoint('Get Dashboard Stats', 'GET', '/dashboard/stats');
  await testEndpoint('Get Monthly Performance', 'GET', '/dashboard/monthly-performance');
  await testEndpoint('Get Category Distribution', 'GET', '/dashboard/category-distribution');
  await testEndpoint('Get Branch Performance', 'GET', '/dashboard/branch-performance');

  // Test 11: Users (if auth is set up)
  console.log('\n📋 Testing Users Module...');
  await testEndpoint('Get All Users', 'GET', '/users');
  await testEndpoint('Get All Roles', 'GET', '/users/roles/all');

  // Summary
  console.log('\n' + '='.repeat(60));
  console.log('\n📊 TEST SUMMARY');
  console.log('='.repeat(60));
  console.log(`✅ Passed: ${testResults.passed}`);
  console.log(`❌ Failed: ${testResults.failed}`);
  console.log(`📈 Success Rate: ${((testResults.passed / (testResults.passed + testResults.failed)) * 100).toFixed(2)}%`);

  if (testResults.errors.length > 0) {
    console.log('\n❌ ERRORS:');
    testResults.errors.forEach((error, index) => {
      console.log(`${index + 1}. ${error}`);
    });
  }

  console.log('\n✨ Testing Complete!');
}

// Run tests
runAllTests().catch(console.error);

