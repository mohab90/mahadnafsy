-- 15 Dec 2026, the owner: «تعديلات ربط الجدوال دي لازم تتعمل لازم لازم» (QA 74).
-- Real foreign keys for the links between tables that tools/table-links-check.cjs found without one, read on the live database on 15 Dec.
-- Each key is added with foreign_key_checks off for that one statement: old rows are not checked and not changed, so the migration never
-- fails on an old row that points at nothing, and no row is deleted or rewritten. From now on a new or changed link must name a row that exists.
-- ON DELETE: CASCADE only for rows that belong to a parent the system really deletes (a user's sessions, a plan's instalments, a notification's
-- reads, a consultation's rating, a therapist's blocked days); SET NULL for an optional link to such a parent; RESTRICT for everything else
-- (those parents are never deleted, only archived). ON UPDATE CASCADE everywhere.
-- Left without a key on purpose (no row changed): see api/tools/table-links-check.cjs NOT_KEYED and the owner's list.

SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `attendance_logs`
  ADD CONSTRAINT fk_attendance_logs_leave_id FOREIGN KEY IF NOT EXISTS (`leave_id`) REFERENCES `leaves` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_attendance_logs_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `bonus_adjustments`
  ADD CONSTRAINT fk_bonus_adjustments_payment_id FOREIGN KEY IF NOT EXISTS (`payment_id`) REFERENCES `payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_bonus_adjustments_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `checkout_reminders`
  ADD CONSTRAINT fk_checkout_reminders_order_id FOREIGN KEY IF NOT EXISTS (`order_id`) REFERENCES `orders` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `classroom_bookings`
  ADD CONSTRAINT fk_classroom_bookings_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `client_course_dates`
  ADD CONSTRAINT fk_client_course_dates_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `client_ratings`
  ADD CONSTRAINT fk_client_ratings_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `commission_rules`
  ADD CONSTRAINT fk_commission_rules_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `community_posts`
  ADD CONSTRAINT fk_community_posts_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `consultation_ratings`
  ADD CONSTRAINT fk_consultation_ratings_consultation_id FOREIGN KEY IF NOT EXISTS (`consultation_id`) REFERENCES `consultations` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `consultation_reschedules`
  ADD CONSTRAINT fk_consultation_reschedules_consultation_id FOREIGN KEY IF NOT EXISTS (`consultation_id`) REFERENCES `consultations` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `consultations`
  ADD CONSTRAINT fk_consultations_order_id FOREIGN KEY IF NOT EXISTS (`order_id`) REFERENCES `orders` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `course_ratings`
  ADD CONSTRAINT fk_course_ratings_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `course_waitlist`
  ADD CONSTRAINT fk_course_waitlist_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `crm_coaching_reviews`
  ADD CONSTRAINT fk_crm_coaching_reviews_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `crm_commissions`
  ADD CONSTRAINT fk_crm_commissions_payroll_run_id FOREIGN KEY IF NOT EXISTS (`payroll_run_id`) REFERENCES `payroll_runs` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `crm_forecast_submissions`
  ADD CONSTRAINT fk_crm_forecast_submissions_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `crm_quotes`
  ADD CONSTRAINT fk_crm_quotes_lead_id FOREIGN KEY IF NOT EXISTS (`lead_id`) REFERENCES `leads` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_crm_quotes_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `customer_devices`
  ADD CONSTRAINT fk_customer_devices_user_id FOREIGN KEY IF NOT EXISTS (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `daqqi_attendance_events`
  ADD CONSTRAINT fk_daqqi_attendance_events_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `disciplinary_records`
  ADD CONSTRAINT fk_disciplinary_records_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `dokki_certificate_request_items`
  ADD CONSTRAINT fk_dokki_certificate_request_items_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `drip_enrollments`
  ADD CONSTRAINT fk_drip_enrollments_lead_id FOREIGN KEY IF NOT EXISTS (`lead_id`) REFERENCES `leads` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_drip_enrollments_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `email_verifications`
  ADD CONSTRAINT fk_email_verifications_user_id FOREIGN KEY IF NOT EXISTS (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `employee_bonuses`
  ADD CONSTRAINT fk_employee_bonuses_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `employee_documents`
  ADD CONSTRAINT fk_employee_documents_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `enps_responses`
  ADD CONSTRAINT fk_enps_responses_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `expenses`
  ADD CONSTRAINT fk_expenses_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `extra_request_tracking`
  ADD CONSTRAINT fk_extra_request_tracking_payment_id FOREIGN KEY IF NOT EXISTS (`payment_id`) REFERENCES `payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `forum_upvotes`
  ADD CONSTRAINT fk_forum_upvotes_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `imported_shipments`
  ADD CONSTRAINT fk_imported_shipments_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `inbox_notes`
  ADD CONSTRAINT fk_inbox_notes_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `inbox_threads`
  ADD CONSTRAINT fk_inbox_threads_lead_id FOREIGN KEY IF NOT EXISTS (`lead_id`) REFERENCES `leads` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_inbox_threads_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `incoming_transfers`
  ADD CONSTRAINT fk_incoming_transfers_payment_id FOREIGN KEY IF NOT EXISTS (`payment_id`) REFERENCES `payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `installment_entries`
  ADD CONSTRAINT fk_installment_entries_plan_id FOREIGN KEY IF NOT EXISTS (`plan_id`) REFERENCES `installment_plans` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `installment_plans`
  ADD CONSTRAINT fk_installment_plans_payment_id FOREIGN KEY IF NOT EXISTS (`payment_id`) REFERENCES `payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_installment_plans_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `instructor_fees`
  ADD CONSTRAINT fk_instructor_fees_payroll_run_id FOREIGN KEY IF NOT EXISTS (`payroll_run_id`) REFERENCES `payroll_runs` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_instructor_fees_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_instructor_fees_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `instructor_rate_change_requests`
  ADD CONSTRAINT fk_instructor_rate_change_requests_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `instructor_rates`
  ADD CONSTRAINT fk_instructor_rates_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `kpi_actuals`
  ADD CONSTRAINT fk_kpi_actuals_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `kpi_targets`
  ADD CONSTRAINT fk_kpi_targets_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `leads`
  ADD CONSTRAINT fk_leads_merged_into_lead_id FOREIGN KEY IF NOT EXISTS (`merged_into_lead_id`) REFERENCES `leads` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `leaves`
  ADD CONSTRAINT fk_leaves_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `lecture_progress`
  ADD CONSTRAINT fk_lecture_progress_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `live_stream_attendance`
  ADD CONSTRAINT fk_live_stream_attendance_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `notification_reads`
  ADD CONSTRAINT fk_notification_reads_notification_id FOREIGN KEY IF NOT EXISTS (`notification_id`) REFERENCES `notifications` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `notifications`
  ADD CONSTRAINT fk_notifications_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `nps_responses`
  ADD CONSTRAINT fk_nps_responses_payment_id FOREIGN KEY IF NOT EXISTS (`payment_id`) REFERENCES `payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_nps_responses_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `orders`
  ADD CONSTRAINT fk_orders_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `otp_codes`
  ADD CONSTRAINT fk_otp_codes_user_id FOREIGN KEY IF NOT EXISTS (`user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `payment_attempts`
  ADD CONSTRAINT fk_payment_attempts_payment_id FOREIGN KEY IF NOT EXISTS (`payment_id`) REFERENCES `payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `payment_branch_reviews`
  ADD CONSTRAINT fk_payment_branch_reviews_payment_id FOREIGN KEY IF NOT EXISTS (`payment_id`) REFERENCES `payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `payment_intents`
  ADD CONSTRAINT fk_payment_intents_payment_id FOREIGN KEY IF NOT EXISTS (`payment_id`) REFERENCES `payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_payment_intents_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `payment_links`
  ADD CONSTRAINT fk_payment_links_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `payment_proofs`
  ADD CONSTRAINT fk_payment_proofs_order_id FOREIGN KEY IF NOT EXISTS (`order_id`) REFERENCES `orders` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_payment_proofs_payment_attempt_id FOREIGN KEY IF NOT EXISTS (`payment_attempt_id`) REFERENCES `payment_attempts` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `payments`
  ADD CONSTRAINT fk_payments_refund_of_payment_id FOREIGN KEY IF NOT EXISTS (`refund_of_payment_id`) REFERENCES `payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `paymob_order_links`
  ADD CONSTRAINT fk_paymob_order_links_order_id FOREIGN KEY IF NOT EXISTS (`order_id`) REFERENCES `orders` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `payroll_items`
  ADD CONSTRAINT fk_payroll_items_payroll_run_id FOREIGN KEY IF NOT EXISTS (`payroll_run_id`) REFERENCES `payroll_runs` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_payroll_items_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `performance_appraisals`
  ADD CONSTRAINT fk_performance_appraisals_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `physical_checkins`
  ADD CONSTRAINT fk_physical_checkins_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `privacy_requests`
  ADD CONSTRAINT fk_privacy_requests_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `push_subscriptions`
  ADD CONSTRAINT fk_push_subscriptions_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_push_subscriptions_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `refund_requests`
  ADD CONSTRAINT fk_refund_requests_blamed_staff_id FOREIGN KEY IF NOT EXISTS (`blamed_staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_refund_requests_payment_id FOREIGN KEY IF NOT EXISTS (`payment_id`) REFERENCES `payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_refund_requests_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_refund_requests_ticket_id FOREIGN KEY IF NOT EXISTS (`ticket_id`) REFERENCES `support_tickets` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `refunds`
  ADD CONSTRAINT fk_refunds_payment_id FOREIGN KEY IF NOT EXISTS (`payment_id`) REFERENCES `payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_refunds_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `salary_advances`
  ADD CONSTRAINT fk_salary_advances_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `salary_payouts`
  ADD CONSTRAINT fk_salary_payouts_payroll_run_id FOREIGN KEY IF NOT EXISTS (`payroll_run_id`) REFERENCES `payroll_runs` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_salary_payouts_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `salary_structures`
  ADD CONSTRAINT fk_salary_structures_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `site_activation_links`
  ADD CONSTRAINT fk_site_activation_links_payment_id FOREIGN KEY IF NOT EXISTS (`payment_id`) REFERENCES `payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_site_activation_links_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_site_activation_links_user_id FOREIGN KEY IF NOT EXISTS (`user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `social_contact_adds`
  ADD CONSTRAINT fk_social_contact_adds_lead_id FOREIGN KEY IF NOT EXISTS (`lead_id`) REFERENCES `leads` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `staff_absences`
  ADD CONSTRAINT fk_staff_absences_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `staff_announcement_seen`
  ADD CONSTRAINT fk_staff_announcement_seen_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `staff_documents`
  ADD CONSTRAINT fk_staff_documents_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `staff_leave_days_entered`
  ADD CONSTRAINT fk_staff_leave_days_entered_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `staff_messages`
  ADD CONSTRAINT fk_staff_messages_payment_id FOREIGN KEY IF NOT EXISTS (`payment_id`) REFERENCES `payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_staff_messages_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `staff_offboarding`
  ADD CONSTRAINT fk_staff_offboarding_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `staff_resignations`
  ADD CONSTRAINT fk_staff_resignations_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `staff`
  ADD CONSTRAINT fk_staff_manager_id FOREIGN KEY IF NOT EXISTS (`manager_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_staff_user_id FOREIGN KEY IF NOT EXISTS (`user_id`) REFERENCES `users` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `subscriber_requests`
  ADD CONSTRAINT fk_subscriber_requests_lead_id FOREIGN KEY IF NOT EXISTS (`lead_id`) REFERENCES `leads` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_subscriber_requests_payment_id FOREIGN KEY IF NOT EXISTS (`payment_id`) REFERENCES `payments` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_subscriber_requests_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `subscriber_subscriptions`
  ADD CONSTRAINT fk_subscriber_subscriptions_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `subscribers`
  ADD CONSTRAINT fk_subscribers_lead_id FOREIGN KEY IF NOT EXISTS (`lead_id`) REFERENCES `leads` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_subscribers_merged_into_id FOREIGN KEY IF NOT EXISTS (`merged_into_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `subscriptions`
  ADD CONSTRAINT fk_subscriptions_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `support_messages`
  ADD CONSTRAINT fk_support_messages_ticket_id FOREIGN KEY IF NOT EXISTS (`ticket_id`) REFERENCES `support_tickets` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `support_tickets`
  ADD CONSTRAINT fk_support_tickets_refund_request_id FOREIGN KEY IF NOT EXISTS (`refund_request_id`) REFERENCES `refund_requests` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `therapist_blocked_dates`
  ADD CONSTRAINT fk_therapist_blocked_dates_therapist_id FOREIGN KEY IF NOT EXISTS (`therapist_id`) REFERENCES `therapists` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `therapists`
  ADD CONSTRAINT fk_therapists_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `ticket_attachments`
  ADD CONSTRAINT fk_ticket_attachments_ticket_id FOREIGN KEY IF NOT EXISTS (`ticket_id`) REFERENCES `support_tickets` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `ticket_chat_presence`
  ADD CONSTRAINT fk_ticket_chat_presence_ticket_id FOREIGN KEY IF NOT EXISTS (`ticket_id`) REFERENCES `support_tickets` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `ticket_events`
  ADD CONSTRAINT fk_ticket_events_ticket_id FOREIGN KEY IF NOT EXISTS (`ticket_id`) REFERENCES `support_tickets` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `user_mfa_recovery_codes`
  ADD CONSTRAINT fk_user_mfa_recovery_codes_user_id FOREIGN KEY IF NOT EXISTS (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `user_sessions`
  ADD CONSTRAINT fk_user_sessions_user_id FOREIGN KEY IF NOT EXISTS (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `warehouse_sheet_certificates`
  ADD CONSTRAINT fk_warehouse_sheet_certificates_lead_id FOREIGN KEY IF NOT EXISTS (`lead_id`) REFERENCES `leads` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT fk_warehouse_sheet_certificates_subscriber_id FOREIGN KEY IF NOT EXISTS (`subscriber_id`) REFERENCES `subscribers` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
SET STATEMENT foreign_key_checks=0 FOR ALTER TABLE `work_schedules`
  ADD CONSTRAINT fk_work_schedules_staff_id FOREIGN KEY IF NOT EXISTS (`staff_id`) REFERENCES `staff` (`id`) ON DELETE RESTRICT ON UPDATE CASCADE;
