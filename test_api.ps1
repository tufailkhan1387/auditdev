# PowerShell script to test all API endpoints
$baseUrl = "http://localhost:5000/api"
$results = @()

function Test-Endpoint {
    param($name, $method, $url, $body = $null, $expectedStatus = 200)
    
    try {
        $headers = @{
            "Content-Type" = "application/json"
        }
        
        if ($method -eq "GET") {
            $response = Invoke-WebRequest -Uri "$baseUrl$url" -Method GET -Headers $headers -UseBasicParsing
        } elseif ($method -eq "POST") {
            $jsonBody = $body | ConvertTo-Json
            $response = Invoke-WebRequest -Uri "$baseUrl$url" -Method POST -Headers $headers -Body $jsonBody -UseBasicParsing
        } elseif ($method -eq "PUT") {
            $jsonBody = $body | ConvertTo-Json
            $response = Invoke-WebRequest -Uri "$baseUrl$url" -Method PUT -Headers $headers -Body $jsonBody -UseBasicParsing
        } elseif ($method -eq "DELETE") {
            $response = Invoke-WebRequest -Uri "$baseUrl$url" -Method DELETE -Headers $headers -UseBasicParsing
        }
        
        if ($response.StatusCode -eq $expectedStatus) {
            Write-Host "✅ $name - PASSED" -ForegroundColor Green
            return @{ Success = $true; Data = ($response.Content | ConvertFrom-Json) }
        } else {
            Write-Host "❌ $name - FAILED (Status: $($response.StatusCode))" -ForegroundColor Red
            return @{ Success = $false; Error = "Status: $($response.StatusCode)" }
        }
    } catch {
        Write-Host "❌ $name - ERROR: $($_.Exception.Message)" -ForegroundColor Red
        return @{ Success = $false; Error = $_.Exception.Message }
    }
}

Write-Host "`n🚀 Starting API Tests...`n" -ForegroundColor Cyan
Write-Host "=" * 60

# Test 1: Health Check
Write-Host "`n📋 Testing Health Check..." -ForegroundColor Yellow
$health = Test-Endpoint "Health Check" "GET" "/health"

# Test 2: Categories
Write-Host "`n📋 Testing Categories Module..." -ForegroundColor Yellow
$cat1 = Test-Endpoint "Create Category 1" "POST" "/categories" @{
    name = "Quality Assurance"
    weight = 30
    audit_points = 100
} 201

$cat2 = Test-Endpoint "Create Category 2" "POST" "/categories" @{
    name = "Customer Service"
    weight = 25
    audit_points = 80
} 201

Test-Endpoint "Get All Categories" "GET" "/categories"
Test-Endpoint "Get Total Weight" "GET" "/categories/stats/total-weight"

if ($cat1.Success) {
    $catId = $cat1.Data.id
    Test-Endpoint "Update Category" "PUT" "/categories/$catId" @{
        name = "Quality Assurance Updated"
        weight = 35
        audit_points = 120
    }
}

# Test 3: Subcategories
Write-Host "`n📋 Testing Subcategories Module..." -ForegroundColor Yellow
if ($cat1.Success) {
    $catId = $cat1.Data.id
    $sub1 = Test-Endpoint "Create Subcategory 1" "POST" "/subcategories" @{
        name = "Code Review"
        category_id = $catId
    } 201
    
    $sub2 = Test-Endpoint "Create Subcategory 2" "POST" "/subcategories" @{
        name = "Testing"
        category_id = $catId
    } 201
    
    Test-Endpoint "Get All Subcategories" "GET" "/subcategories"
    Test-Endpoint "Get Subcategories by Category" "GET" "/subcategories/category/$catId"
    
    if ($sub1.Success) {
        $subId = $sub1.Data.id
        Test-Endpoint "Update Subcategory" "PUT" "/subcategories/$subId" @{
            name = "Code Review Updated"
            category_id = $catId
        }
    }
}

# Test 4: Staff
Write-Host "`n📋 Testing Staff Module..." -ForegroundColor Yellow
$staff1 = Test-Endpoint "Create Staff 1" "POST" "/staff" @{
    name = "John Doe"
    designation = "Senior Developer"
    phone = "+1234567890"
    address = "123 Main St"
    joining_date = "2023-01-15"
    current_level = 1
} 201

$staff2 = Test-Endpoint "Create Staff 2" "POST" "/staff" @{
    name = "Jane Smith"
    designation = "Project Manager"
    phone = "+1234567891"
    joining_date = "2022-06-01"
    current_level = 2
} 201

Test-Endpoint "Get All Staff" "GET" "/staff"

if ($staff1.Success) {
    $staffId = $staff1.Data.id
    Test-Endpoint "Update Staff" "PUT" "/staff/$staffId" @{
        name = "John Doe Updated"
        designation = "Lead Developer"
        phone = "+1234567890"
        current_level = 3
    }
}

# Test 5: Tasks
Write-Host "`n📋 Testing Tasks Module..." -ForegroundColor Yellow
if ($cat1.Success) {
    $catId = $cat1.Data.id
    $subs = Test-Endpoint "Get Subcategories" "GET" "/subcategories"
    
    if ($subs.Success -and $subs.Data.Count -gt 0) {
        $subId = $subs.Data[0].id
        $task1 = Test-Endpoint "Create Task 1" "POST" "/tasks" @{
            category_id = $catId
            subcategory_id = $subId
            level = 3
            points = 50
            task_details = "Review code for quality and best practices"
        } 201
        
        $task2 = Test-Endpoint "Create Task 2" "POST" "/tasks" @{
            category_id = $catId
            subcategory_id = $subId
            level = 2
            points = 30
            task_details = "Perform unit testing"
        } 201
        
        Test-Endpoint "Get All Tasks" "GET" "/tasks"
        
        if ($task1.Success) {
            $taskId = $task1.Data.id
            Test-Endpoint "Update Task" "PUT" "/tasks/$taskId" @{
                category_id = $catId
                subcategory_id = $subId
                level = 4
                points = 75
                task_details = "Updated task details"
            }
        }
    }
}

# Test 6: Audits
Write-Host "`n📋 Testing Audits Module..." -ForegroundColor Yellow
if ($staff1.Success -and $cat1.Success) {
    $staffId = $staff1.Data.id
    $catId = $cat1.Data.id
    $subs = Test-Endpoint "Get Subcategories" "GET" "/subcategories"
    $tasks = Test-Endpoint "Get Tasks" "GET" "/tasks"
    
    if ($subs.Success -and $subs.Data.Count -gt 0 -and $tasks.Success -and $tasks.Data.Count -gt 0) {
        $subId = $subs.Data[0].id
        $taskId = $tasks.Data[0].id
        
        Test-Endpoint "Create Audit (Single Staff)" "POST" "/audits" @{
            staff_id = $staffId
            category_id = $catId
            subcategory_id = $subId
            task_id = $taskId
            status = "pending"
        } 201
        
        if ($staff2.Success) {
            $staff2Id = $staff2.Data.id
            Test-Endpoint "Create Audit (Multiple Staff)" "POST" "/audits" @{
                staff_ids = @($staffId, $staff2Id)
                category_id = $catId
                subcategory_id = $subId
                task_id = $taskId
                status = "pending"
            } 201
        }
        
        Test-Endpoint "Get All Audits" "GET" "/audits"
        Test-Endpoint "Get Audits with Filters" "GET" "/audits?status=pending&category_id=$catId"
    }
}

# Test 7: Bonuses
Write-Host "`n📋 Testing Bonuses Module..." -ForegroundColor Yellow
$bonus1 = Test-Endpoint "Create Bonus 1" "POST" "/bonuses" @{
    name = "Bronze Bonus"
    points_required = 1000
    reward = "$100 Gift Card"
} 201

$bonus2 = Test-Endpoint "Create Bonus 2" "POST" "/bonuses" @{
    name = "Silver Bonus"
    points_required = 2500
    reward = "$250 Gift Card"
} 201

Test-Endpoint "Get All Bonuses" "GET" "/bonuses"
Test-Endpoint "Get Earned Bonuses" "GET" "/bonuses/earned"
Test-Endpoint "Get Earned Bonuses with Filters" "GET" "/bonuses/earned?level=1"

if ($bonus1.Success) {
    $bonusId = $bonus1.Data.id
    Test-Endpoint "Update Bonus" "PUT" "/bonuses/$bonusId" @{
        name = "Bronze Bonus Updated"
        points_required = 1200
        reward = "$120 Gift Card"
    }
}

# Test 8: Level Management
Write-Host "`n📋 Testing Level Management Module..." -ForegroundColor Yellow
Test-Endpoint "Get All Level Settings" "GET" "/level-management"
Test-Endpoint "Get Level Setting by ID" "GET" "/level-management/1"
Test-Endpoint "Auto-Upgrade Staff Levels" "POST" "/level-management/auto-upgrade"

# Test 9: Branches
Write-Host "`n📋 Testing Branches Module..." -ForegroundColor Yellow
$branch1 = Test-Endpoint "Create Branch 1" "POST" "/branches" @{
    name = "Main Branch"
    address = "123 Main St, City"
    phone = "+1234567890"
    email = "main@example.com"
} 201

$branch2 = Test-Endpoint "Create Branch 2" "POST" "/branches" @{
    name = "North Branch"
    address = "456 North Ave, City"
    phone = "+1234567891"
    email = "north@example.com"
} 201

Test-Endpoint "Get All Branches" "GET" "/branches"

if ($branch1.Success) {
    $branchId = $branch1.Data.id
    Test-Endpoint "Update Branch" "PUT" "/branches/$branchId" @{
        name = "Main Branch Updated"
        address = "123 Main St, Updated City"
        phone = "+1234567890"
        email = "main@example.com"
    }
}

# Test 10: Dashboard
Write-Host "`n📋 Testing Dashboard Module..." -ForegroundColor Yellow
Test-Endpoint "Get Dashboard Stats" "GET" "/dashboard/stats"
Test-Endpoint "Get Monthly Performance" "GET" "/dashboard/monthly-performance"
Test-Endpoint "Get Category Distribution" "GET" "/dashboard/category-distribution"
Test-Endpoint "Get Branch Performance" "GET" "/dashboard/branch-performance"

# Test 11: Users
Write-Host "`n📋 Testing Users Module..." -ForegroundColor Yellow
Test-Endpoint "Get All Users" "GET" "/users"
Test-Endpoint "Get All Roles" "GET" "/users/roles/all"

Write-Host "`n" + ("=" * 60) -ForegroundColor Cyan
Write-Host "Testing Complete!" -ForegroundColor Green

