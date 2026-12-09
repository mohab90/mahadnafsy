'use strict';
// «عدد الليدز» and «التحويل» per sales rep, one query for every screen that shows them per person (9 Dec 2026, the plan the owner approved: «المحصّل وعدد الليدز
// والتحويل من دالة واحدة»). The leads a rep RECEIVED in the stretch are those created in it on their name (hidden and deleted ones are not leads); CONVERTED is
// how many of those same leads became clients (lib/leadStatuses.js CONVERTED_SQL) — one population, so the rate is converted / received.
// The performance board (lib/performanceBoard.js) and the target board (lib/staffTargetBoard.js) both read it; their money comes from lib/salesMoney.js.

const { CONVERTED_SQL } = require('./leadStatuses');

const num = value => Number(value) || 0;

/** Map rep id → { received, converted, rate } for the leads created in [startUtc, endUtc). `rate` is a whole percent, 0 with no leads. */
async function leadsByRep(db, { tenantId, startUtc, endUtc }) {
  const [rows] = await db.query(
    `SELECT l.assigned_sales_id AS id, COUNT(*) AS received, SUM(l.status IN ${CONVERTED_SQL}) AS converted FROM leads l
      WHERE l.tenant_id = ? AND l.deleted_at IS NULL AND l.hidden = 0 AND l.assigned_sales_id IS NOT NULL AND l.created_at >= ? AND l.created_at < ?
      GROUP BY l.assigned_sales_id`, [tenantId, startUtc, endUtc]);
  return new Map(rows.map(row => [String(row.id), conversionOf(row.received, row.converted)]));
}

/** The figures of one rep, or of a branch or the institute added up the same way. */
function conversionOf(received, converted) {
  const r = num(received); const c = num(converted);
  return { received: r, converted: c, rate: r ? Math.round((c / r) * 100) : 0 };
}

module.exports = { leadsByRep, conversionOf };
