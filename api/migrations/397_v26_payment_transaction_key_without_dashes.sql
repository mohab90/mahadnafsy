-- 16 Nov 2026 full test: «QA-OP-161101» was refused as a second payment but « qa-op 161101» was taken. The stored comparison key (migration 391) took out spaces, line breaks and case but kept
-- the dash, so the same transfer typed with a dash and with a space were two keys. The key now takes the dash out too — the rule an incoming transfer's number already follows
-- (lib/incomingTransfers.js referenceKeyOf) — so a payment and a transfer are compared the same way. Not unique: old rows may repeat a number (api/tools/duplicate-transaction-ids.cjs).
ALTER TABLE payments
  MODIFY COLUMN transaction_key VARCHAR(191)
    GENERATED ALWAYS AS (NULLIF(LOWER(REPLACE(REPLACE(REPLACE(REPLACE(REPLACE(TRIM(transaction_id) COLLATE utf8mb4_unicode_ci, ' ', ''), '-', ''), CHAR(9), ''), CHAR(10), ''), CHAR(13), '')), '')) STORED;
