-- 19 Nov 2026, the owner: a transfer linked to a payment leaves «التحويلات» and the payment shows who linked it. Who tied it, by name, as the
-- transfer's recorder is kept (recorded_by_name); lib/incomingTransfers.js linkTransfer writes it.
ALTER TABLE incoming_transfers
  ADD COLUMN IF NOT EXISTS linked_by_name VARCHAR(191) NULL AFTER linked_at;
