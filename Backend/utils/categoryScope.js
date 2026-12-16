/**
 * Strict role-based isolation for categories and subcategories.
 * - Super Admin (branch_id NULL): only records with branch_id IS NULL.
 * - Branch user: only records with branch_id = user.branch_id.
 * Use at backend query level for all category/subcategory access.
 */

function getBranchId(auth) {
  if (!auth) return null
  if (auth.branchId != null) return auth.branchId
  if (auth.branch_id != null) return auth.branch_id
  return null
}

/** Returns { where: 'branch_id IS NULL'|'branch_id = ?', params: []|[branchId] } */
function getCategoryScope(auth) {
  const branchId = getBranchId(auth)
  if (branchId == null) {
    return { where: 'branch_id IS NULL', params: [] }
  }
  return { where: 'branch_id = ?', params: [branchId] }
}

/** Returns { where, whereCat, catTable, params, catParams } for subcategory + category scope */
function getSubcategoryScope(auth) {
  const branchId = getBranchId(auth)
  if (branchId == null) {
    return {
      where: 's.branch_id IS NULL',
      whereCat: 'c.branch_id IS NULL',
      catTable: 'branch_id IS NULL',
      params: [],
      catParams: []
    }
  }
  return {
    where: 's.branch_id = ?',
    whereCat: 'c.branch_id = ?',
    catTable: 'branch_id = ?',
    params: [branchId],
    catParams: [branchId]
  }
}

module.exports = {
  getBranchId,
  getCategoryScope,
  getSubcategoryScope
}
