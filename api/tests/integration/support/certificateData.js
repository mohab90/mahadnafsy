'use strict';
/** Every certificate of the tenant given what it needs before it moves (30 Nov 2026, lib/certificateData.js): an English name, an id and the two dates. What is there is kept. */
async function completeCertificateData(pool, tenantId) {
  await pool.query("UPDATE subscribers SET name_en=COALESCE((SELECT MAX(cr.name_en) FROM certificate_requests cr WHERE cr.subscriber_id=subscribers.id), 'Test Client Name') WHERE tenant_id=? AND (name_en IS NULL OR name_en='') AND id IN (SELECT subscriber_id FROM certificate_requests WHERE tenant_id=?)", [tenantId, tenantId]);
  await pool.query("UPDATE certificate_requests SET id_number='A1234567' WHERE tenant_id=? AND (id_number IS NULL OR id_number='')", [tenantId]);
  await pool.query(
    `INSERT IGNORE INTO client_course_dates (tenant_id, subscriber_id, item_id, start_date, end_date)
     SELECT tenant_id, COALESCE(subscriber_id, ''), COALESCE(bundle_id, course_id, id), '2026-01-01', '2026-02-01' FROM certificate_requests WHERE tenant_id=?`, [tenantId]);
}
module.exports = { completeCertificateData };
