'use strict';

// The clients who still owe and have paid nothing for a while (the owner, 3 Dec 2026: «جدول للعملاء الاونلاين اللي عدا عليهم شهرين مدفعوش ولا دفعه ويبقي في امكانيه
// تبدل … العميل دا من مسئول تحصيل لمسئول اخر», and the assistant's daily report of what clients owe, online and Dokki). What a client owes is the one reading every
// screen uses (lib/outstandingBalances.js loadClientBalances → lib/clientItems.js); the last payment is their latest paid payment of any kind, else the day they joined.

const { loadClientBalances, clientOwes } = require('./outstandingBalances');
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
 * Every client of the scope who owes something (lib/outstandingBalances.js loadClientBalances: the one reading of what a client owes), with how long they have been
 * silent: their last paid payment, else the day they joined. `branches` narrows to those branch codes (null: every branch); `where`/`params` narrow further (alias s).
 * Each: { id, name, code, phone, branch, officerId, officerName, salesName, outstanding (pounds), unconverted?, lastPaid (null: never), sinceDays, from }.
 * An import placeholder (lib/placeholderClient.js) owes nothing here, as everywhere loadClientBalances is read.
 */
async function owingClients(db, { tenantId, branches = ONLINE_BRANCHES, where = '', params = [], today = cairoToday() }) {
  const scope = branches ? { where: ` AND s.branch IN (?)${where}`, params: [branches, ...params] } : { where, params };
  const { clients, rates } = await loadClientBalances(db, { tenantId, ...scope });
  const owing = [];
  for (const { row, items } of clients) {
    const owes = clientOwes(items, rates);
    if (owes) owing.push({ row, outstanding: owes.outstanding, unconverted: owes.unconverted });
  }
  if (!owing.length) return [];
  const lastPaidOf = await lastPaidDays(db, tenantId, owing.map(entry => entry.row.id));
  return owing.map(({ row, outstanding, unconverted }) => {
    const lastPaid = lastPaidOf.get(String(row.id)) || null;
    const from = lastPaid || safeDateOnly(row.created_at);
    return {
      id: row.id, name: row.name, code: row.client_code || null, phone: row.phone || null, branch: row.branch,
      officerId: row.assigned_cs_id || null, officerName: row.assigned_cs_name || null, salesName: row.assigned_sales_name || null,
      outstanding, ...(Object.keys(unconverted).length ? { unconverted } : {}), lastPaid, sinceDays: from ? Math.max(0, daysBetween(from, today)) : null, from,
    };
  });
}

/**
 * Clients of `branches` who owe something and whose last paid payment (else their joining day) is more than `days` days before `today`, the longest silent first.
 * Each: { id, name, code, phone, branch, officerId, officerName, salesName, outstanding (pounds), unconverted?, lastPaid (null: never), sinceDays }.
 */
async function clientsNotPayingFor(db, { tenantId, branches = ONLINE_BRANCHES, days = 60, today = cairoToday() }) {
  const cutoff = addDaysToDateOnly(today, -days);
  return (await owingClients(db, { tenantId, branches, today }))
    .filter(entry => entry.from && entry.from < cutoff)
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : b.outstanding - a.outstanding))
    .map(({ from, ...entry }) => entry);
}

// ── «متأخر» (the 28-day rule) read from what clients owe ─────────────────────────────────────────────────────────────────────────────────────────────
// The rule (17 Nov 2026, the owner) is «pay every 28 days». It was read from the instalment plans, which are almost unused (one plan on production, 4 Dec 2026), so every
// board said «0 متأخرين» while 2,500 online clients owed money they had not paid for months. Late is now: an online client who owes something and whose last payment
// (else their joining day) is more than LATE_DAYS days ago — the same reading as the 40-day list. One answer, held five minutes, for every board, branch and the daily alert.
const LATE_DAYS = 28;

/**
 * Every client who owes, of every branch (or of one, by `branchId`), held five minutes: the one read «تقرير التقادم», «المتأخرين», the alert, the installments page
 * and the daily report all cut their figure from, so they cannot drift apart (17 Dec 2026 live test: five debt totals, 7.66M to 12.70M).
 */
function allOwingClients(db, { tenantId, branchId = null, today = cairoToday() }) {
  const { cached } = require('./db');
  return cached(`figures:owing-clients:${tenantId}:${branchId || 'all'}:${today}`, 5 * 60 * 1000, () => owingClients(db, {
    tenantId, branches: null, today, ...(branchId ? { where: ' AND s.branch_id=?', params: [branchId] } : {}),
  }));
}

/** Silent more than `days` days (their last payment, else their joining day): late by the owner's rule when days is LATE_DAYS. */
const silentFor = (row, days = LATE_DAYS) => row.sinceDays != null && Number(row.sinceDays) > days;
const ONLINE = new Set(ONLINE_BRANCHES);

/** The late online clients (LATE_DAYS), the longest silent first: a cut of allOwingClients. */
async function lateClients(db, { tenantId, today = cairoToday() }) {
  return (await allOwingClients(db, { tenantId, today }))
    .filter(row => ONLINE.has(row.branch) && silentFor(row))
    .sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : b.outstanding - a.outstanding))
    .map(({ from, ...entry }) => entry);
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
    daysLate: daysLateOf(row), ownerId: row.officerId, ownerName: row.officerName || row.salesName || null,
  }));
  return {
    summary: { count: late.length, clients: late.length, withoutOwner, neverPaid, byCurrency: late.length ? { EGP: Math.round(egp) } : {}, owners: [...owners.values()] },
    rows,
  };
}

// ── how old the debts are ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────
// One set of bands for «تقرير التقادم» and the «المديونيات» card of the accounts summary and the management board (17 Dec 2026 live test: the ageing read the
// instalment plans, whose days are all ahead, so it said «0 متأخر» in every band while the alert said 8.5 million were late). A band is by days since the client's
// last payment (else since joining); the first band is not late: they paid within LATE_DAYS.
const AGING_BANDS = [
  { key: 'current', label: `حالي (دفع في آخر ${LATE_DAYS} يوم)`, upTo: LATE_DAYS, late: false },
  { key: 'd60', label: `${LATE_DAYS + 1}–60 يوم`, upTo: 60, late: true },
  { key: 'd90', label: '61–90 يوم', upTo: 90, late: true },
  { key: 'd180', label: '3–6 شهور', upTo: 180, late: true },
  { key: 'older', label: 'أكتر من 6 شهور', upTo: Infinity, late: true },
];
const bandIndexOf = row => AGING_BANDS.findIndex(band => (Number(row.sinceDays) || 0) <= band.upTo);

/**
 * Owing rows (owingClients) into the bands: [{ key, label, late, count, egp, unconverted }]; and the totals: { clients, egp, unconverted, late, lateOnline } — `late`
 * every branch's clients silent past LATE_DAYS, `lateOnline` the online ones among them: the management board's alert (lateClients) is that figure.
 */
function agingBands(rows) {
  const bands = AGING_BANDS.map(band => ({ key: band.key, label: band.label, late: band.late, count: 0, egp: 0, unconverted: {} }));
  const total = { clients: 0, egp: 0, unconverted: {}, late: { clients: 0, egp: 0, unconverted: {} }, lateOnline: { clients: 0, egp: 0, unconverted: {} } };
  const addInto = (into, row) => {
    into.egp += Number(row.outstanding) || 0;
    for (const [currency, amount] of Object.entries(row.unconverted || {})) into.unconverted[currency] = round2((into.unconverted[currency] || 0) + amount);
  };
  for (const row of rows) {
    const band = bands[Math.max(0, bandIndexOf(row))];
    band.count += 1; addInto(band, row);
    total.clients += 1; addInto(total, row);
    if (band.late) { total.late.clients += 1; addInto(total.late, row); }
    if (band.late && ONLINE.has(row.branch)) { total.lateOnline.clients += 1; addInto(total.lateOnline, row); }
  }
  for (const into of [...bands, total, total.late, total.lateOnline]) into.egp = Math.round(into.egp);
  return { bands, total };
}

/** Days past the LATE_DAYS grace: 0 for a client who is not late. */
const daysLateOf = row => Math.max(0, (Number(row.sinceDays) || 0) - LATE_DAYS);

module.exports = { owingClients, allOwingClients, silentFor, clientsNotPayingFor, ONLINE_BRANCHES, LATE_DAYS, lateClients, lateFigures, AGING_BANDS, agingBands, daysLateOf };
