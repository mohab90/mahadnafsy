'use strict';
// What a payment is for, when its row says nothing (9 Dec 2026 report, item 34: all 14 payments waiting for review carried an empty name). Read from where
// the name lives — the course, the track, the certificate request — and never copied onto the payment.
const { ITEM_JOINS, ITEM_NAME_SQL } = require('./certificateData');

async function paymentItemNames(db, tenantId, rows) {
  const unnamed = rows.filter(row => !String(row.item_title || '').trim());
  const ids = field => [...new Set(unnamed.map(row => row[field]).filter(Boolean))];
  const read = async (sql, list) => new Map(list.length ? (await db.query(sql, [tenantId, list]))[0].map(r => [String(r.id), r.name]) : []);
  const [courses, bundles, certificates] = await Promise.all([
    read('SELECT id, title AS name FROM courses WHERE tenant_id=? AND id IN (?)', ids('course_id')),
    read('SELECT id, title AS name FROM bundles WHERE tenant_id=? AND id IN (?)', ids('bundle_id')),
    read(`SELECT cr.id, ${ITEM_NAME_SQL} AS name FROM certificate_requests cr ${ITEM_JOINS} WHERE cr.tenant_id=? AND cr.id IN (?)`, ids('certificate_request_id')),
  ]);
  return row => {
    const stored = String(row.item_title || '').trim();
    if (stored) return stored;
    const certificate = certificates.get(String(row.certificate_request_id));
    if (certificate) return `شهادة ${certificate}`;
    return courses.get(String(row.course_id)) || bundles.get(String(row.bundle_id)) || null;
  };
}

module.exports = { paymentItemNames };
