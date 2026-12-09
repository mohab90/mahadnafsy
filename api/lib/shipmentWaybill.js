'use strict';
// «رقم البوليصة على كل شحنة، ورسالة للعميل لما شحنته تخرج (بعدد قليل)» (9 Dec 2026, the plan the owner approved). The waybill is kept on the things of a shipping
// run (shipment_batch_items.waybill, migration 479). Saving it tells each client in it, once per run, on WhatsApp — the kind «الشحن», which leaves only when the
// owner switches it on in «قنوات الرسائل» (lib/whatsapp.js PANEL_CATEGORIES), so nothing goes out before they choose to.

const outbox = require('./outbox');
const { toDialable } = require('./phoneNumber');

const KINDS = ['request', 'institute', 'extra', 'imported'];

// Whose each shipped thing is, by its desk.
const OWNER_SQL = `
  SELECT 'request' AS kind, cr.id, cr.subscriber_id FROM certificate_requests cr WHERE cr.tenant_id=?
  UNION ALL SELECT 'institute', cc.id, cc.subscriber_id FROM course_completions cc WHERE cc.tenant_id=?
  UNION ALL SELECT 'extra', p.id, p.subscriber_id FROM payments p WHERE p.tenant_id=?
  UNION ALL SELECT 'imported', i.id, i.subscriber_id FROM imported_shipments i WHERE i.tenant_id=?`;

/**
 * Puts the waybill on these things of the run (only those in it) and queues one message per client of them. Returns { updated, messaged }.
 */
async function setWaybill(db, { tenantId, batchId, items, waybill }) {
  const number = String(waybill ?? '').trim().slice(0, 60);
  const wanted = (Array.isArray(items) ? items : []).slice(0, 500)
    .map(item => ({ kind: String(item?.kind || ''), id: String(item?.id || '').slice(0, 100) })).filter(item => KINDS.includes(item.kind) && item.id);
  if (!wanted.length) return { updated: 0, messaged: 0 };
  const [[batch]] = await db.query('SELECT id, company FROM shipment_batches WHERE tenant_id=? AND id=?', [tenantId, batchId]);
  if (!batch) throw Object.assign(new Error('الدفعة مش موجودة'), { status: 404 });
  const pairs = wanted.map(() => '(?,?)').join(',');
  const flat = wanted.flatMap(item => [item.kind, item.id]);
  const [done] = await db.query(`UPDATE shipment_batch_items SET waybill=? WHERE tenant_id=? AND batch_id=? AND (kind, item_id) IN (${pairs})`,
    [number || null, tenantId, batch.id, ...flat]);
  if (!number) return { updated: done.affectedRows, messaged: 0 };

  const [clients] = await db.query(
    `SELECT DISTINCT s.id, s.name, s.phone FROM shipment_batch_items bi
       JOIN (${OWNER_SQL}) o ON o.kind=bi.kind AND o.id=bi.item_id
       JOIN subscribers s ON s.id=o.subscriber_id AND s.tenant_id=bi.tenant_id AND s.deleted_at IS NULL
      WHERE bi.tenant_id=? AND bi.batch_id=? AND (bi.kind, bi.item_id) IN (${pairs})`,
    [tenantId, tenantId, tenantId, tenantId, tenantId, batch.id, ...flat]);
  let messaged = 0;
  for (const client of clients) {
    const phone = toDialable(client.phone);
    if (!phone) continue;
    const first = String(client.name || '').trim().split(/\s+/)[0] || '';
    const message = [`أهلاً ${first} 👋`, `شحنتك من معهد الدراسات النفسية خرجت${batch.company ? ` مع ${batch.company}` : ''} 📦`, `رقم البوليصة: ${number}`,
      'لو عندك أي سؤال عنها ابعتلنا هنا.'].join('\n');
    const queued = await outbox.enqueue({
      channel: 'whatsapp', recipient: phone, payload: { message, category: 'shipping' },
      tenantId, dedupeKey: `shipment:${batch.id}:${client.id}`, refType: 'subscriber', refId: client.id,
    }, db);
    if (queued) messaged += 1;
  }
  return { updated: done.affectedRows, messaged };
}

module.exports = { setWaybill };
