-- 10 Dec 2026, the owner: «حازم ووليد وفاطمه عفاره بدون بصمه». An employee the institute does not ask to punch in has no attendance: the fingerprint import
-- passes them by and the payroll charges them no absence or lateness. They were given made-up device numbers («0», «00», «000») instead, and an employee with a
-- device number and no punch all month is absent all month (lib/attendanceImport.js): November's run had Hazem at a net of 0.
--
-- Rollback: ALTER TABLE staff DROP COLUMN IF EXISTS attendance_exempt;

ALTER TABLE staff ADD COLUMN IF NOT EXISTS attendance_exempt TINYINT(1) NOT NULL DEFAULT 0;
