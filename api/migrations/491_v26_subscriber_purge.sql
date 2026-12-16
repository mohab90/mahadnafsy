-- 16 Dec 2026, the owner: «عاوز يكون في مسح نهائي بعد الارشفه صلاحيه للادمن فقط».
-- A permanently deleted customer keeps their row only so the money they paid still adds up in the
-- boxes, the books and the reports: their name, phone, email and every personal field are wiped
-- (lib/privacyService.js anonymizeSubscriber), and purged_at takes them out of the archive for good.
ALTER TABLE subscribers ADD COLUMN IF NOT EXISTS purged_at DATETIME NULL DEFAULT NULL;
ALTER TABLE subscribers ADD COLUMN IF NOT EXISTS purged_by VARCHAR(255) NULL DEFAULT NULL;
