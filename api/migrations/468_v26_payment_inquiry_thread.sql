-- 4 Dec 2026, the owner: «في صفحه المدفوعات لما بنبعت استفسار لازم يظهر الرد والاستفسارات القديمه علي نفس التحويل دا … ولما نطلب تعديل دفعه لموظف يبقي في
-- امكانيه للموظف انه يعمل تعديل طول ما الدفعه قيد المراجعه». A message about a payment names it (payment_id), says whether it asks a question or an edit
-- (inquiry_kind), and a reply names the message it answers (reply_to_id). An inquiry the owner sends has no staff row behind it: author_user keeps who sent it,
-- so the employee can still answer it.
--
-- Rollback:
--   ALTER TABLE staff_messages DROP INDEX idx_staff_messages_payment, DROP COLUMN payment_id, DROP COLUMN inquiry_kind, DROP COLUMN reply_to_id, DROP COLUMN author_user;

ALTER TABLE staff_messages ADD COLUMN IF NOT EXISTS payment_id VARCHAR(64) NULL DEFAULT NULL;
ALTER TABLE staff_messages ADD COLUMN IF NOT EXISTS inquiry_kind VARCHAR(16) NULL DEFAULT NULL;
ALTER TABLE staff_messages ADD COLUMN IF NOT EXISTS reply_to_id VARCHAR(36) NULL DEFAULT NULL;
ALTER TABLE staff_messages ADD COLUMN IF NOT EXISTS author_user VARCHAR(191) NULL DEFAULT NULL;
ALTER TABLE staff_messages ADD INDEX IF NOT EXISTS idx_staff_messages_payment (tenant_id, payment_id, created_at);
