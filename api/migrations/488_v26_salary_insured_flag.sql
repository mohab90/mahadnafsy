-- 14 Dec 2026, the owner: «خليه مانيول لان معظمهم مش عاوز يتامن عليه اللي أتامن عليه بنسجل في حسابه انه متامن ومبلغ خصم التأمين».
-- Whether the employee is insured, on the salary structure beside the insurance amount HR types. Payroll takes insurance off only when it is set.
-- Left empty (NULL) it means what it always did: the insurance amount in the structure is taken off. So no payslip changes, and a structure saved by
-- any other path keeps working; HR's box writes 1 or 0.
--
-- Rollback: ALTER TABLE salary_structures DROP COLUMN is_insured;

ALTER TABLE salary_structures ADD COLUMN IF NOT EXISTS is_insured TINYINT(1) NULL DEFAULT NULL AFTER deduction_tax;
