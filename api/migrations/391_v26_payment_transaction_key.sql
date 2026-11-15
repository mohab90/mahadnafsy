-- 15 Nov 2026, the owner: «رقم العملية في التحويل لازم يتسجل مرة واحدة بس». The column payments.transaction_id was already unique to the letter, so «ab 12» and «AB12» passed as two operations.
-- transaction_key is the number as it is compared: spaces and line breaks taken out, lower case, nothing when it says nothing. It is not unique (the old data may repeat a number: api/tools/duplicate-transaction-ids.cjs reports them);
-- the rule is enforced where a payment is written (lib/transactionReference.js) and this index makes that look-up cheap.
ALTER TABLE payments
  ADD COLUMN IF NOT EXISTS transaction_key VARCHAR(191)
    GENERATED ALWAYS AS (NULLIF(LOWER(REPLACE(REPLACE(REPLACE(REPLACE(TRIM(transaction_id) COLLATE utf8mb4_unicode_ci, ' ', ''), CHAR(9), ''), CHAR(10), ''), CHAR(13), '')), '')) STORED;
ALTER TABLE payments ADD INDEX IF NOT EXISTS idx_payments_tenant_txn_key (tenant_id, transaction_key);
