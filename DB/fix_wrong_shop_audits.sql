-- Fix audit rows saved under a shop the staff is not assigned to (staff_shops).
-- Same rules as the fix run on the local DB on 2026-11-09:
--   * staff assigned to exactly 1 shop  -> move the row to that shop
--   * staff assigned to several shops   -> move only if, on that same day, the staff's correct rows
--                                          are in exactly 1 assigned shop; otherwise leave it
--   * skip if the target shop already has a row for the same staff + task + day (avoids doubling)
--   * staff with no shop assignment     -> not touched
-- Every moved row is recorded in audits_shop_fix_backup (undo query at the bottom).
-- Take a full DB backup before running this on the live server.

-- 1) Backup table
CREATE TABLE IF NOT EXISTS audits_shop_fix_backup (
  audit_id INT PRIMARY KEY,
  old_shop_id INT,
  new_shop_id INT,
  fixed_at DATETIME DEFAULT CURRENT_TIMESTAMP
);

-- 2) Work out the target shop for every wrong-shop row
DROP TEMPORARY TABLE IF EXISTS shop_fix_plan;
CREATE TEMPORARY TABLE shop_fix_plan AS
SELECT
  a.id AS audit_id,
  a.staff_id,
  a.task_id,
  a.shop_id AS old_shop_id,
  COALESCE(a.audit_date, DATE(a.created_at)) AS audit_day,
  CASE
    WHEN (SELECT COUNT(*) FROM staff_shops x WHERE x.staff_id = a.staff_id) = 1
      THEN (SELECT x.shop_id FROM staff_shops x WHERE x.staff_id = a.staff_id)
    WHEN (SELECT COUNT(DISTINCT e.shop_id)
            FROM audits e
            JOIN staff_shops y ON y.staff_id = e.staff_id AND y.shop_id = e.shop_id
           WHERE e.staff_id = a.staff_id
             AND COALESCE(e.audit_date, DATE(e.created_at)) = COALESCE(a.audit_date, DATE(a.created_at))) = 1
      THEN (SELECT MIN(e.shop_id)
              FROM audits e
              JOIN staff_shops y ON y.staff_id = e.staff_id AND y.shop_id = e.shop_id
             WHERE e.staff_id = a.staff_id
               AND COALESCE(e.audit_date, DATE(e.created_at)) = COALESCE(a.audit_date, DATE(a.created_at)))
    ELSE NULL
  END AS new_shop_id
FROM audits a
WHERE a.shop_id IS NOT NULL
  AND EXISTS (SELECT 1 FROM staff_shops x WHERE x.staff_id = a.staff_id)
  AND NOT EXISTS (SELECT 1 FROM staff_shops x WHERE x.staff_id = a.staff_id AND x.shop_id = a.shop_id);

-- 3) Drop rows whose shop is not certain, or whose target shop already has the same staff + task + day
DELETE FROM shop_fix_plan WHERE new_shop_id IS NULL;

DELETE p FROM shop_fix_plan p
WHERE EXISTS (
  SELECT 1 FROM audits d
   WHERE d.staff_id = p.staff_id
     AND d.task_id = p.task_id
     AND d.id <> p.audit_id
     AND d.shop_id = p.new_shop_id
     AND COALESCE(d.audit_date, DATE(d.created_at)) = p.audit_day
);

-- 4) Preview (optional): how many rows will move
SELECT COUNT(*) AS rows_to_move FROM shop_fix_plan;

-- 5) Apply
START TRANSACTION;

INSERT INTO audits_shop_fix_backup (audit_id, old_shop_id, new_shop_id)
SELECT audit_id, old_shop_id, new_shop_id FROM shop_fix_plan;

UPDATE audits a
JOIN shop_fix_plan p ON p.audit_id = a.id
SET a.shop_id = p.new_shop_id
WHERE a.shop_id = p.old_shop_id;

COMMIT;

DROP TEMPORARY TABLE IF EXISTS shop_fix_plan;

-- Undo (only if needed):
-- UPDATE audits a JOIN audits_shop_fix_backup b ON b.audit_id = a.id SET a.shop_id = b.old_shop_id;
