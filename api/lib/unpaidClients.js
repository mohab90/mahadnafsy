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

// ── «متأخر» (the 28-day rule) read from what clients owe ─────────────────────────────────────────────────────────────────────────────────────────────
// The rule (17 Nov 2026, the owner) is «pay every 28 days». It was read from the instalment plans, which are almost unused (one plan on production, 4 Dec 2026), so every
// board said «0 متأخرين» while 2,500 online clients owed money they had not paid for months. Late is now: an online client who owes something and whose last payment
// (else their joining day) is more than LATE_DAYS days ago — the same reading as the 40-day list. One answer, held five minutes, for every board, branch and the daily alert.
const LATE_DAYS = 28;

function lateClients(db, { tenantId, today = cairoToday() }) {
  const { cached } = require('./db');
  return cached(`figures:late-clients:${tenantId}:${today}`, 5 * 60 * 1000, () => clientsNotPayingFor(db, { tenantId, days: LATE_DAYS, today }));
}

/**
 * The late clients as the 28-day boards and the alert read them: { summary: { count, clients, withoutOwner, neverPaid, byCurrency, owners }, rows } —
 * rows the oldest `limit`, each { planId, subscriberId, name, code, phone, branch, title, currency, amount, dueDate, lastPaymentDate, referenceDate, daysLate, ownerId, ownerName }.
 */
function lateFigures(all, { branches = null, limit = 100, today = cairoToday() } = {}) {
  const wanted = branches ? new Set(branches) : null;
  const late = wanted ? all.filter(row => wanted.has(row.branch || 'OTHER')) : all;
  const owners = new Map(); let withoutOwner = 0; let neverPaid = 0; let egp = 0;
  for (const row of late) {
    egp += Number(row.outstanding) || 0;
    if (!row.lastPaid) neverPaid += 1;
    if (!row.officerId) { withoutOwner += 1; continue; }
    const owner = owners.get(row.officerId) || { ownerId: row.officerId, plans: 0, clients: 0, egp: 0 };
    owner.plans += 1; owner.clients += 1; owner.egp += Number(row.outstanding) || 0;
    owners.set(row.officerId, owner);
  }
  const rows = late.slice(0, Number(limit)).map(row => ({
    planId: row.id, subscriberId: row.id, name: row.name || '—', code: row.code, phone: row.phone, branch: row.branch, title: null, currency: 'EGP',
    amount: round2(row.outstanding), dueDate: null, lastPaymentDate: row.lastPaid, referenceDate: row.lastPaid,
    daysLate: Math.max(0, (Number(row.sinceDays) || 0) - LATE_DAYS), ownerId: row.officerId, ownerName: row.officerName || row.salesName || null,
  }));
  return {
    summary: { count: late.length, clients: late.length, withoutOwner, neverPaid, byCurrency: late.length ? { EGP: Math.round(egp) } : {}, owners: [...owners.values()] },
    rows,
  };
}

module.exports = { clientsNotPayingFor, ONLINE_BRANCHES, LATE_DAYS, lateClients, lateFigures };
