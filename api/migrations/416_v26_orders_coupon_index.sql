-- 18 Nov 2026, speed: «الخصومات» lists each promo code with how many paid orders carry it, one count per code over every order (1.4 s for 8 codes at 60,000 orders: no index
-- starts from the code). With the code in an index each count is a few rows.
ALTER TABLE orders ADD INDEX IF NOT EXISTS idx_orders_tenant_coupon (tenant_id, coupon_code, status, deleted_at);
