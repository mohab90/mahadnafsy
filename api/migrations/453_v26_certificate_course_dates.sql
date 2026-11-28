-- 28 Nov 2026, the owner (Nashwa, Dokki): «لما ببعت الشهادات ... تاريخ بداية ونهاية الكورس». The Dokki branch asking for a round's institute certificates now gives the dates the
-- course ran from and to; the certificate prints «completed 60 training hours from 3 Nov 2026 to 15 Dec 2026» in place of «... in 2026» when both are set.
--
-- Rollback: ALTER TABLE course_completions DROP COLUMN cert_start_date, DROP COLUMN cert_end_date;

ALTER TABLE course_completions
  ADD COLUMN IF NOT EXISTS cert_start_date DATE NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS cert_end_date DATE NULL DEFAULT NULL;
