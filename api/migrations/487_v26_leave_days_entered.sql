-- 14 Dec 2026, the owner: «اي أجازه معتمده بتتخصم من رصيد الاجازات ال٢١ يوم اعملي مكان أدخلك فيه كل واحد من الموظفين خد كام يوم اجازه طول السنه عشان في يناير
-- اللي به رصيد إجازات بياخذه مكافاه». The leave days an employee took in a year that the system holds no record of (taken before it was used, or never requested in
-- it), entered by HR: one figure per employee and year. lib/leaveBalance.js adds them to the days the year's 21 lost to approved leaves and free days.
--
-- Rollback: DROP TABLE IF EXISTS staff_leave_days_entered;

CREATE TABLE IF NOT EXISTS staff_leave_days_entered (
  id VARCHAR(36) NOT NULL,
  tenant_id VARCHAR(64) NOT NULL,
  staff_id VARCHAR(36) NOT NULL,
  year SMALLINT UNSIGNED NOT NULL,
  days DECIMAL(5,1) NOT NULL DEFAULT 0,
  note VARCHAR(255) DEFAULT NULL,
  updated_by VARCHAR(255) DEFAULT NULL,
  updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
  PRIMARY KEY (id),
  UNIQUE KEY uq_leave_days_entered (tenant_id, staff_id, year)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
