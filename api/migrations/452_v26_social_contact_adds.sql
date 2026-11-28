-- 28 Nov 2026, the owner: every customer who writes on Messenger, WhatsApp or Instagram is recorded, but not mixed into «العملاء المحتملين» —
-- they have their own tab in «قاعدة العملاء» («عملاء السوشيال»), and a rep adds the real ones (phone, name, course) as a lead in «محلي جديد».
-- The social contact is the lead the first message made (source messenger_inbound / instagram_inbound / whatsapp_inbound), hidden from the CRM
-- lists. Adding it turns that same row into a real lead — one row per person, so the conversation stays on it and the number is never held twice.
-- This table says which contacts were added, by whom and when, so the same contact cannot be added twice.
--
-- Rollback: DROP TABLE social_contact_adds;   (the contacts show as «not added» again; the leads the reps made stay)

CREATE TABLE IF NOT EXISTS social_contact_adds (
  tenant_id VARCHAR(64) NOT NULL,
  lead_id VARCHAR(36) NOT NULL,
  added_by VARCHAR(36) NULL DEFAULT NULL,
  added_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (tenant_id, lead_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
