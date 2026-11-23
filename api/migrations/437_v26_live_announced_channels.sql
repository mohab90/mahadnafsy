-- 23 Nov 2026, the owner: the lives screen lets the desk choose what goes out when a live is announced: a notice on the site only, the notice and WhatsApp, or WhatsApp only.
-- The live keeps the channels it has been announced on ('site', 'whatsapp' or 'both', the union over every announcement) so the screen can say what was sent.
ALTER TABLE live_streams ADD COLUMN IF NOT EXISTS announced_channels VARCHAR(16) DEFAULT NULL;
