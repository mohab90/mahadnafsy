-- 18 Nov 2026, audit fixes: a WhatsApp campaign to «كل العملاء / كل الليدز» reached the newest 20,000 only. It now walks the whole audience a page at a time
-- (lib/whatsappCampaigns.js continueQueuedCampaigns): where the walk stands, and whether every page is queued (1 for every campaign before this).
ALTER TABLE whatsapp_campaigns ADD COLUMN IF NOT EXISTS audience_cursor VARCHAR(255) NULL, ADD COLUMN IF NOT EXISTS audience_done TINYINT(1) NOT NULL DEFAULT 1;
