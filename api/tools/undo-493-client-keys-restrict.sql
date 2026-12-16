-- Undo of migration 493: the nine keys on subscribers back to ON DELETE CASCADE, as they were on the live database on 16 Dec 2026.
-- Run by hand only, with the owner's yes.

ALTER TABLE `cohort_members` DROP FOREIGN KEY IF EXISTS fk_cohort_member_subscriber;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `cohort_members`
  ADD CONSTRAINT fk_cohort_member_subscriber FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE `course_completions` DROP FOREIGN KEY IF EXISTS fk_coursecomp_sub;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `course_completions`
  ADD CONSTRAINT fk_coursecomp_sub FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE `daqqi_attendees` DROP FOREIGN KEY IF EXISTS fk_att_subscriber;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `daqqi_attendees`
  ADD CONSTRAINT fk_att_subscriber FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE `enrollments` DROP FOREIGN KEY IF EXISTS fk_enroll_subscriber;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `enrollments`
  ADD CONSTRAINT fk_enroll_subscriber FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE `issued_certificates` DROP FOREIGN KEY IF EXISTS fk_issued_cert_subscriber;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `issued_certificates`
  ADD CONSTRAINT fk_issued_cert_subscriber FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE `lecture_completions` DROP FOREIGN KEY IF EXISTS fk_comp_sub;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `lecture_completions`
  ADD CONSTRAINT fk_comp_sub FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE `payments` DROP FOREIGN KEY IF EXISTS fk_payments_subscriber;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `payments`
  ADD CONSTRAINT fk_payments_subscriber FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE `payment_proofs` DROP FOREIGN KEY IF EXISTS fk_pp_subscriber;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `payment_proofs`
  ADD CONSTRAINT fk_pp_subscriber FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT;
ALTER TABLE `quiz_attempts` DROP FOREIGN KEY IF EXISTS fk_qa_subscriber;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `quiz_attempts`
  ADD CONSTRAINT fk_qa_subscriber FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE CASCADE ON UPDATE RESTRICT;
