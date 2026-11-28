-- 28 Nov 2026, the owner: «لما بنرفع شهادات او غيره بنطلب صورة بطاقه او صورة شخصيه او الموهل اعملها مع جوجل درايف بردو». Beside the personal photo and the
-- identity card (migration 278), the picture of the client's qualification goes to Google Drive and the client's row keeps only its link (lib/clientPhotos.js).
--
-- Rollback: ALTER TABLE subscribers DROP COLUMN qualification_photo_url;

ALTER TABLE subscribers
  ADD COLUMN IF NOT EXISTS qualification_photo_url VARCHAR(500) NULL DEFAULT NULL;
