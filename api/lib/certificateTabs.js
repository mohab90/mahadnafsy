'use strict';

// «الشهادات الخارجية»'s tabs (29 Nov 2026, the owner) and how many certificates each holds — the requests and the warehouse sheet's certificates. One reading for the
// page's own tabs, the management page's certificate card and customer service's «مستنية» (6 Dec 2026, L13: the management page said «في الشحن 0» while the page said 3,
// and customer service «448 مستنية» while the page said «طلبات جديدة 193»).

const OLD_CERTIFICATES_BEFORE = '2026-10-01';
const RETIRED_STAGES = ['ISSUED', 'AT_BRANCH'];
const BEFORE_WAREHOUSE = ['PENDING', 'PRICED', 'PAID', 'NOT_SENT', 'IN_PROGRESS'];
const CERT_TABS = {
  new: { era: 'new', statuses: BEFORE_WAREHOUSE },
  warehouse: { statuses: ['IN_WAREHOUSE', ...RETIRED_STAGES] },
  shipping: { statuses: ['SHIPPED'] },
  delivered: { statuses: ['DELIVERED'] },
  returned: { statuses: ['RETURNED'] },
  old: { era: 'old', statuses: BEFORE_WAREHOUSE },
  all: {},
};
const SHEET_TAB_OF = { IN_PROGRESS: 'new', IN_WAREHOUSE: 'warehouse', SHIPPED: 'shipping', DELIVERED: 'delivered', RETURNED: 'returned' };

/** { counts, sheetCounts, wanted, total }: per tab, the requests (counts) and the sheet's certificates (sheetCounts); total = both, per tab. */
async function certificateTabCounts(db, tenantId) {
  const [[rows], [sheet], [[wanted]]] = await Promise.all([
    db.query(`SELECT status, requested_at >= ? AS is_new, COUNT(*) AS n FROM certificate_requests WHERE tenant_id = ? GROUP BY status, is_new`, [OLD_CERTIFICATES_BEFORE, tenantId]),
    db.query('SELECT status, COUNT(*) AS n FROM warehouse_sheet_certificates WHERE tenant_id = ? GROUP BY status', [tenantId]),
    db.query(
      `SELECT (SELECT COUNT(*) FROM certificate_requests WHERE tenant_id = ? AND wanted_at IS NOT NULL) + (SELECT COUNT(*) FROM warehouse_sheet_certificates WHERE tenant_id = ? AND wanted_at IS NOT NULL) AS n`,
      [tenantId, tenantId]),
  ]);
  const zero = () => Object.fromEntries(Object.keys(CERT_TABS).map(key => [key, 0]));
  const counts = zero();
  for (const row of rows) {
    const status = String(row.status).toUpperCase();
    for (const [key, tab] of Object.entries(CERT_TABS)) {
      if (tab.statuses && !tab.statuses.includes(status)) continue;
      if (tab.era === 'new' && !Number(row.is_new)) continue;
      if (tab.era === 'old' && Number(row.is_new)) continue;
      counts[key] += Number(row.n);
    }
  }
  const sheetCounts = zero();
  for (const row of sheet) {
    const tab = SHEET_TAB_OF[String(row.status).toUpperCase()];
    if (tab) sheetCounts[tab] += Number(row.n);
    sheetCounts.all += Number(row.n);
  }
  const total = Object.fromEntries(Object.keys(CERT_TABS).map(key => [key, counts[key] + sheetCounts[key]]));
  return { counts, sheetCounts, total, wanted: Number(wanted?.n) || 0 };
}

module.exports = { OLD_CERTIFICATES_BEFORE, RETIRED_STAGES, BEFORE_WAREHOUSE, CERT_TABS, SHEET_TAB_OF, certificateTabCounts };
