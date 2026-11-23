-- 23 Nov 2026, the owner: «بنضيف تحويلات بصفر زيادة على اليمين أو الشمال ... اقفلها عشان مايتكررش».
-- reference_zero_key is the operation number as lib/transferReferenceKey.js zeroStrippedKeyOf makes it: no spaces or dashes, lower case, the zeros at both ends
-- taken off, and NULL when fewer than 6 characters are left (a short number is never matched). 123456, 0123456, 1234560 and 01234560 hold the same key.
-- The index finds a transfer by it. It is not unique here: the rows already on the ledger may hold such pairs, and a unique key would stop the migration (and
-- the deploy) on them. tools/remove-zero-padded-duplicate-transfers.cjs removes them and, once none is left, adds uq_incoming_transfer_zero_key
-- (tenant_id, reference_zero_key) so the database refuses the next one whatever path writes it.
ALTER TABLE incoming_transfers
  ADD COLUMN IF NOT EXISTS reference_zero_key varchar(191) GENERATED ALWAYS AS (
    CASE WHEN CHAR_LENGTH(REGEXP_REPLACE(REGEXP_REPLACE(LOWER(reference), '[[:space:]-]+', ''), '^0+|0+$', '')) >= 6
         THEN REGEXP_REPLACE(REGEXP_REPLACE(LOWER(reference), '[[:space:]-]+', ''), '^0+|0+$', '')
         ELSE NULL END) STORED,
  ADD INDEX IF NOT EXISTS idx_incoming_transfers_zero_key (tenant_id, reference_zero_key);
