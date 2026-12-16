-- «صندوق خدمة العملاء»: every customer message in one place, filtered by department (the owner, 16 Dec 2026).
-- A WhatsApp, Messenger or Instagram conversation now carries the department that handles it, like a support ticket
-- does. NULL is the sales team, where every conversation lands today; forwarding it to another department sets it.
ALTER TABLE `inbox_threads`
  ADD COLUMN IF NOT EXISTS `department` VARCHAR(40) NULL DEFAULT NULL AFTER `assigned_at`,
  ADD INDEX IF NOT EXISTS `idx_inbox_thread_department` (`tenant_id`, `status`, `department`);
