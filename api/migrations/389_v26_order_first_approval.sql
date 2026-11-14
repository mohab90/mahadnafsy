-- 14 Nov 2026, QA of the four-eyes rule: a payment of 50,000 EGP or more needs a second approver, but the rule lived only on the receipt (payment_proofs), so an order
-- of that size with no receipt uploaded (a desk order, the old path) was confirmed by one person. The first approval of such an order is kept on the order itself:
-- who gave it and when, NULL until then and on every order written before this. The confirm route reads it to know that a different person must give the second.
ALTER TABLE orders
  ADD COLUMN IF NOT EXISTS first_approver_id VARCHAR(64) NULL DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS first_approved_at DATETIME NULL DEFAULT NULL;
