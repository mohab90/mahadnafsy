-- 7 Dec 2026, the owner: «طلب الاسترداد لفلوس كورس ولا شهاده ولا استشارة ولا اخري لازم يتحدد ويكون بناءا علي حجزة». A refund request names what the money was for.
-- COURSE, CERTIFICATE, CONSULTATION or OTHER (a book, a carnet, anything else). The requests already open are read from their payment, else they were for a course.
--
-- Rollback: ALTER TABLE refund_requests DROP COLUMN refund_type;

ALTER TABLE refund_requests ADD COLUMN IF NOT EXISTS refund_type VARCHAR(20) NULL DEFAULT NULL;

UPDATE refund_requests r
  LEFT JOIN payments p ON p.tenant_id = r.tenant_id AND p.id = r.payment_id
   SET r.refund_type = CASE
         WHEN p.payment_type = 'CERTIFICATE' THEN 'CERTIFICATE'
         WHEN p.payment_type = 'CONSULTATION' THEN 'CONSULTATION'
         WHEN p.payment_type IN ('BOOK', 'CARNEH', 'OTHER') THEN 'OTHER'
         ELSE 'COURSE' END
 WHERE r.refund_type IS NULL;
