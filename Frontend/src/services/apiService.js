import api from './api'

// Auth
export const authService = {
  login: (credentials) => api.post('/auth/login', credentials),
  register: (userData) => api.post('/auth/register', userData),
  changePassword: (data) => api.post('/auth/change-password', data),
  getProfileStats: () => api.get('/auth/profile-stats')
}

// Categories
export const categoryService = {
  getAll: () => api.get('/categories'),
  getById: (id) => api.get(`/categories/${id}`),
  create: (data) => api.post('/categories', data),
  update: (id, data) => api.put(`/categories/${id}`, data),
  delete: (id) => api.delete(`/categories/${id}`),
  getTotalWeight: () => api.get('/categories/stats/total-weight')
}

// Subcategories
export const subcategoryService = {
  getAll: () => api.get('/subcategories'),
  getByCategory: (categoryId) => api.get(`/subcategories/category/${categoryId}`),
  create: (data) => api.post('/subcategories', data),
  update: (id, data) => api.put(`/subcategories/${id}`, data),
  delete: (id) => api.delete(`/subcategories/${id}`)
}

// Staff
export const staffService = {
  getAll: (branchId, params = {}) => api.get('/staff', { params: { branch_id: branchId, ...params } }),
  getById: (id) => api.get(`/staff/${id}`),
  create: (data) => api.post('/staff', data),
  update: (id, data) => api.put(`/staff/${id}`, data),
  updatePaidStatus: (id, isPaid) => api.put(`/staff/${id}/paid`, { is_paid: isPaid ? 1 : 0 }),
  updateActiveStatus: (id, isActive) => api.put(`/staff/${id}/active`, { is_active: isActive ? 1 : 0 }),
  delete: (id) => api.delete(`/staff/${id}`)
}

// Tasks
export const taskService = {
  getAll: () => api.get('/tasks'),
  list: (params) => api.get('/tasks/list', { params }),
  getFiltered: (filters) => api.get('/tasks/filter', { params: filters }),
  create: (data) => {
    if (data instanceof FormData) {
      return api.post('/tasks', data)
    }
    if (data.reference_photo && typeof data.reference_photo !== 'string') {
      const formData = new FormData()
      Object.keys(data).forEach(key => {
        if (data[key] !== null && data[key] !== undefined && !Number.isNaN(data[key])) {
          formData.append(key, data[key])
        }
      })
      return api.post('/tasks', formData)
    }
    return api.post('/tasks', data)
  },
  update: (id, data) => {
    if (data instanceof FormData) {
      return api.put(`/tasks/${id}`, data)
    }
    if (data.reference_photo && typeof data.reference_photo !== 'string') {
      const formData = new FormData()
      Object.keys(data).forEach(key => {
        if (data[key] !== null && data[key] !== undefined && !Number.isNaN(data[key])) {
          formData.append(key, data[key])
        }
      })
      return api.put(`/tasks/${id}`, formData)
    }
    return api.put(`/tasks/${id}`, data)
  },
  updateLevel: (id, level) => api.patch(`/tasks/${id}/level`, { level }),
  delete: (id) => api.delete(`/tasks/${id}`),
  downloadSample: () => api.get('/tasks/import/sample', { responseType: 'blob' }),
  importTasks: (file) => {
    const formData = new FormData()
    formData.append('file', file)
    return api.post('/tasks/import', formData, {
      headers: {
        'Content-Type': 'multipart/form-data'
      }
    })
  }
}

// Audits
export const auditService = {
  getAll: (branchId, filters) => api.get('/audits', { params: { branch_id: branchId, ...filters } }),
  create: (data) => api.post('/audits', data),
  update: (id, data) => api.put(`/audits/${id}`, data),
  delete: (id) => api.delete(`/audits/${id}`),
  uploadPhoto: (id, formData) => api.patch(`/audits/${id}/photo`, formData),
  uploadShopTaskPhoto: (formData) => api.patch('/audits/shop-task-photo', formData)
}

// Users
export const userService = {
  // Without include_staff, /users excludes Staff role and staff-linked accounts (User Management list).
  getAll: (params) => api.get('/users', params ? { params } : undefined),
  getById: (id) => api.get(`/users/${id}`),
  create: (data) => api.post('/users', data),
  update: (id, data) => api.put(`/users/${id}`, data),
  delete: (id) => api.delete(`/users/${id}`),
  getRoles: () => api.get('/users/roles/all'),
  createRole: (data) => api.post('/users/roles', data),
  updateRole: (id, data) => api.put(`/users/roles/${id}`, data),
  deleteRole: (id) => api.delete(`/users/roles/${id}`)
}

// Branches
export const branchService = {
  getAll: () => api.get('/branches'),
  getById: (id) => api.get(`/branches/${id}`),
  create: (data) => api.post('/branches', data),
  update: (id, data) => api.put(`/branches/${id}`, data),
  delete: (id) => api.delete(`/branches/${id}`)
}

// Shops (create shops separately; then assign staff and link categories)
export const shopService = {
  getAll: () => api.get('/shops'),
  create: (data) => api.post('/shops', data),
  update: (id, data) => api.put(`/shops/${id}`, data),
  delete: (id) => api.delete(`/shops/${id}`)
}

// Dashboard
export const dashboardService = {
  getStats: () => api.get('/dashboard/stats'),
  getMonthlyPerformance: () => api.get('/dashboard/monthly-performance'),
  getCategoryDistribution: () => api.get('/dashboard/category-distribution'),
  getBranchPerformance: () => api.get('/dashboard/branch-performance')
}

// Level Management
export const levelManagementService = {
  getAll: () => api.get('/level-management'),
  getById: (id) => api.get(`/level-management/${id}`),
  create: (data) => api.post('/level-management', data),
  update: (id, data) => api.put(`/level-management/${id}`, data),
  delete: (id) => api.delete(`/level-management/${id}`),
  autoUpgrade: () => api.post('/level-management/auto-upgrade')
}

// Job Roles -> Levels (audit points + upgrade duration)
export const jobRolesService = {
  getAll: () => api.get('/job-roles'),
  create: (data) => api.post('/job-roles', data),
  update: (id, data) => api.put(`/job-roles/${id}`, data),
  delete: (id) => api.delete(`/job-roles/${id}`),
  createLevel: (roleId, data) => api.post(`/job-roles/${roleId}/levels`, data),
  updateLevel: (levelId, data) => api.put(`/job-roles/levels/${levelId}`, data),
  deleteLevel: (levelId) => api.delete(`/job-roles/levels/${levelId}`),
  autoUpgrade: () => api.post('/job-roles/auto-upgrade')
}

// Reports
export const reportService = {
  getAccessWindow: () => api.get('/reports/access-window'),
  /** action: 'share' | 'unshare' — month required for share (YYYY-MM); branch_id for super-admin scope */
  patchStaffReportShare: (staffId, body) => api.patch(`/reports/staff/${staffId}/report-share`, body),
  /** Show / hide one report row (staff_id, report_date, shop_id) in the Staff Auditing Report */
  patchRowVisibility: (body) => api.patch('/reports/row-visibility', body),
  /** action: 'open' | 'close' — lock/unlock auditing for staff on audit_date (YYYY-MM-DD) */
  patchAuditDayStatus: (body) => api.patch('/reports/audit-day-status', body),
  getStaffMonthly: (staffId, month) => api.get('/reports/staff', { params: { staff_id: staffId, month } }),
  getAuditDates: (staffId, month, shopId) => {
    const params = { staff_id: staffId, month }
    if (shopId) params.shop_id = shopId
    return api.get('/reports/audit-dates', { params })
  },
  getStaffTasks: (staffId, month, shopId, date) => {
    const params = { staff_id: staffId, month }
    if (shopId) params.shop_id = shopId
    if (date) params.date = date
    return api.get('/reports/staff-tasks', { params })
  },
  getMonthlyReport: (month, level, branchId, shopId, date, categoryId, startDate, endDate, extraParams) => {
    const params = { month, ...(extraParams || {}) }
    if (date && String(date).trim() !== '') params.date = String(date).trim()
    if (startDate && String(startDate).trim() !== '') params.start_date = String(startDate).trim()
    if (endDate && String(endDate).trim() !== '') params.end_date = String(endDate).trim()
    if (level && level !== '') params.level = level
    // Include branch_id if provided and not empty - this is REQUIRED for super admin
    if (branchId !== undefined && branchId !== null && branchId !== '') {
      const branchIdStr = String(branchId).trim()
      if (branchIdStr && branchIdStr !== 'undefined' && branchIdStr !== 'null' && branchIdStr !== '0') {
        params.branch_id = branchIdStr
      }
    }
    // Shop filter
    if (shopId && shopId !== '') {
      params.shop_id = shopId
    }
    // Category filter
    if (categoryId && categoryId !== '') {
      params.category_id = categoryId
    }
    console.log('API Service - getMonthlyReport:', {
      month,
      date,
      level,
      branchId_received: branchId,
      branchId_type: typeof branchId,
      params_sent: params,
      branch_id_in_params: params.branch_id
    })
    return api.get('/reports/monthly', { params })
  },
  getStaffPerformance: (filters) => api.get('/reports/staff-performance', { params: filters }),
  getStaffYearlyPerformance: (params) => api.get('/reports/staff-performance/yearly', { params }),
  // Which users (managers) performed audits on staff (not staff-centric performance)
  getManagerAudits: (params) => api.get('/reports/manager-audits', { params })
}

// Auditing Report page: same calls as reportService, but the report reads run in real-shop mode
// (real_shops=1 — each audit under the shop where it was done). Actions are reused unchanged.
const REAL_SHOPS = { real_shops: 1 }
export const auditingReportService = {
  ...reportService,
  getAuditDates: (staffId, month, shopId) => {
    const params = { staff_id: staffId, month, ...REAL_SHOPS }
    if (shopId) params.shop_id = shopId
    return api.get('/reports/audit-dates', { params })
  },
  getStaffTasks: (staffId, month, shopId, date) => {
    const params = { staff_id: staffId, month, ...REAL_SHOPS }
    if (shopId) params.shop_id = shopId
    if (date) params.date = date
    return api.get('/reports/staff-tasks', { params })
  },
  getMonthlyReport: (month, level, branchId, shopId, date, categoryId, startDate, endDate) =>
    reportService.getMonthlyReport(month, level, branchId, shopId, date, categoryId, startDate, endDate, REAL_SHOPS)
}

