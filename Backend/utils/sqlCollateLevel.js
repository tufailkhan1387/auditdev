/**
 * FIND_IN_SET compares strings; mixed collations (unicode_ci vs general_ci) or
 * mysql2 params sent as CHARACTER SET binary break the comparison.
 * Normalize both operands to utf8mb4_unicode_ci.
 */
function collateUtf8mb4(expr) {
  const trimmed = String(expr).trim()
  // Bound values from mysql2 often use charset binary — must convert before COLLATE.
  if (trimmed === '?') {
    return 'CONVERT(CAST(? AS CHAR) USING utf8mb4) COLLATE utf8mb4_unicode_ci'
  }
  return `CONVERT(${expr} USING utf8mb4) COLLATE utf8mb4_unicode_ci`
}

function findInSetLevel(needleExpr, listExpr) {
  return `FIND_IN_SET(${collateUtf8mb4(needleExpr)}, ${collateUtf8mb4(listExpr)})`
}

module.exports = { findInSetLevel, collateUtf8mb4 }
