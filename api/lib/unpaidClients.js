'use strict';

// The clients who still owe and have paid nothing for a while (the owner, 3 Dec 2026: «جدول للعملاء الاونلاين اللي عدا عليهم شهرين مدفعوش ولا دفعه ويبقي في امكانيه
// تبدل … العميل دا من مسئول تحصيل لمسئول اخر», and the assistant's daily report of what clients owe, online and Dokki). What a client owes is the one reading every
// screen uses (lib/outstandingBalances.js loadClientBalances → lib/clientItems.js); the last payment is their latest paid payment of any kind, else the day they joined.

const { loadClientBalances } = require('./outstandingBalances');
const { egpOf } = require('./paymentEgp');
const { cairoToday, addDaysToDateOnly, safeDateOnly } = require('./dates');

const ONLINE_BRANCHES = ['ONLINE_EGYPT', 'ONLINE_SAUDI', 'ONLINE_ABROAD'];
const round2 = value => Math.round(value * 100) / 100;
const daysBetween = (from, to) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000);

/** Each client's latest paid payment day ('YYYY-MM-DD'), of any kind. */
async function lastPaidDays(db, tenantId, ids) {
  const out = new Map();
  for (let i = 0; i < ids.length; i += 2000) {
    const [rows] = await db.query(
      `SELECT subscriber_id, DATE_FORMAT(MAX(date), '%Y-%m-%d') AS last_paid FROM payments
        WHERE tenant_id=? AND deleted_at IS NULL AND COALESCE(NULLIF(status, ''), 'paid')='paid' AND amount > 0 AND subscriber_id IN (?)
        GROUP BY subscriber_id`, [tenantId, ids.slice(i, i + 2000)]);
    for (const row of rows) out.set(String(row.subscriber_id), row.last_paid);
  }
  return out;
}

/**
 * Clients of `branches` who owe something and whose last paid payment (else their joining day) is more than `days` days before `today`, the longest silent first.
 * Each: { id, name, code, phone, branch, officerId, officerName, salesName, outstanding (pounds), unconverted?, lastPaid (null: never), sinceDays }.
 */
async function clientsNotPayingFor(db, { tenantId, branches = ONLINE_BRANCHES, days = 60, today = cairoToday() }) {
  const cutoff = addDaysToDateOnly(today, -days);
  const { clients, rates } = await loadClientBalances(db, { tenantId, where: ' AND s.branch IN (?)', params: [branches] });
  const owing = [];
  for (const { row, items } of clients) {
    let outstanding = 0; const unconverted = {};
    for (const item of items) {
      if (!(item.remaining > 0)) continue;
      const pounds = egpOf(item.remaining, item.currency, rates);
      if (pounds === null) unconverted[item.currency] = round2((unconverted[item.currency] || 0) + item.remaining);
      else outstanding += pounds;
    }
    if (outstanding > 0 || Object.keys(unconverted).length) owing.push({ row, outstanding: round2(outstanding), unconverted });
  }
  if (!owing.length) return [];
  const lastPaidOf = await lastPaidDays(db, tenantId, owing.map(entry => entry.row.id));
  return owing
    .map(({ row, outstanding, unconverted }) => {
      const lastPaid = lastPaidOf.get(String(row.id)) || null;
      const from = lastPaid || safeDateOnly(row.created_at);
      return {
        id: row.id, name: row.name, code: row.client_code || null, phone: row.phone || null, branch: row.branch,
        officerId: row.assigned_cs_id || null, officerName: row.assigned_cs_name || null, salesName: row.assigned_sales_name || null,
        outstanding, ...(Object.keys(unconverted).length ? { unconverted } : {}), lastPaid, sinceDays: from ? daysBetween(from, today) : null, from,
      };
    })
    .filter(entry => entry.from && entry.from < cutoff)
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : b.outstanding - a.outstanding))
    .map(({ from, ...entry }) => entry);
}

module.exports = { clientsNotPayingFor, ONLINE_BRANCHES };
