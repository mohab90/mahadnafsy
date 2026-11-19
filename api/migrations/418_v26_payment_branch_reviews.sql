-- 19 Nov 2026, the owner: «مراجعة الدفعات» in the Dokki books shows only the Dokki cash box and the Dokki visa; the branch checks each against its receipts
-- («تأكيد») or writes a note on it («ملاحظة»), and the accountant's review shows what the branch confirmed. One row per payment the branch touched.
CREATE TABLE IF NOT EXISTS payment_branch_reviews (
  tenant_id    VARCHAR(64)   NOT NULL,
  payment_id   VARCHAR(64)   NOT NULL,
  reviewed_at  DATETIME      NULL,
  reviewed_by  VARCHAR(191)  NULL,
  note         VARCHAR(1000) NULL,
  noted_by     VARCHAR(191)  NULL,
  noted_at     DATETIME      NULL,
  PRIMARY KEY (tenant_id, payment_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci;
