'use strict';

// The Dokki (and Tagamoa) screens' clients, chosen on the server (lib/dokkiClients.js):
//   GET /api/admin/dokki/overview    { clients, waiting } — the strip above «جدول الدقي»
//   GET /api/admin/dokki/candidates  the clients a round's pickers offer, a page at a time, with every matching id
//   GET /api/admin/dokki/clients     «عملاء الدقي» a page at a time: { rows, total, tabCounts, followCounts, figures }
//   GET /api/admin/finance/installments  «الحسابات» ← الأقساط: what is owed over every client with a plan, and a page of those clients
// The schedule and «عملاء الدقي» used to stream the branch's whole client list with payments into the browser.

const express = require('express');
const router = express.Router();

const { pool, cached } = require('../../lib/db');
const logger = require('../../lib/logger');
const { parseLimit, parseOffset, sendRouteError, ymd } = require('../../lib/helpers');
const { requireAuth, requireAdminOrStaff, requirePermission } = require('../../middleware/auth');
const { requireDaqqiAccess } = require('../../lib/daqqiAccess');
const { requestedBranch, roundsScopeSql, boundBranch } = require('../../lib/physicalBranches');
const { installmentsSummary, installmentClientIds } = require('../../lib/installmentsOverview');
const { ownOrPlaced } = require('../../lib/coursePlacement');
const { cairoToday, addDaysToDateOnly } = require('../../lib/dates');
const { readFilters } = require('../../lib/staffClientsView');
const { readBranchFacts, overviewOf, candidatesOf } = require('../../lib/dokkiClients');
const { staffClientTools } = require('./stafflists');
const { lecturerAccounts } = require('../../lib/lecturerAccounts');
const { syncBranchLectureFees } = require('../../lib/instructorPay');
const { AUTOMATIC_BONUSES } = require('../../lib/paymentCompensation');

const guards = [requireAuth, requireAdminOrStaff, requirePermission('manage_daqqi'), requireDaqqiAccess];

// The facts both answers read, held 15 s and dropped by the next write (the `figures:` family, lib/httpApp.js).
async function branchFacts(req, branch) {
  const base = staffClientTools.activeClientsBase(req);
  if (!base) return { clients: [], courses: new Map(), rounds: [] };
  const who = req.staffRecord?.id || req.user?.uid || 'admin';
  return cached(`figures:dokki-facts:${req.tenantId}:${branch}:${who}`, 15 * 1000, () => readBranchFacts(pool, req.tenantId, base, branch));
}

router.get('/api/admin/dokki/overview', requireAuth, requireAdminOrStaff, requirePermission('view_branch_clients'), requireDaqqiAccess, async (req, res) => {
  try {
    res.json(overviewOf(await branchFacts(req, requestedBranch(req))));
  } catch (e) { if (!e.statusCode) logger.error('[/api/admin/dokki/overview]', e.message); sendRouteError(res, e); }
});

router.get('/api/admin/dokki/candidates', requireAuth, requireAdminOrStaff, requirePermission('view_branch_clients'), requireDaqqiAccess, async (req, res) => {
  try {
    const text = key => String(req.query[key] ?? '').trim();
    const housing = ['unhoused', 'housed'].includes(text('housing')) ? text('housing') : 'any';
    const matches = candidatesOf(await branchFacts(req, requestedBranch(req)), {
      enrolled: text('enrolled').slice(0, 80), housing, housedFor: text('housedFor').slice(0, 80),
      roundId: text('roundId').slice(0, 80), q: text('q').slice(0, 100),
    });
    const ids = matches.map(client => client.id);
    const limit = parseLimit(req.query.limit, 100, 300);
    const offset = parseOffset(req.query.offset || 0);
    // The page in full (payments, courses, prices — what the picker's rows show); every matching id, for «تحديد الكل».
    res.json({
      rows: await staffClientTools.loadShapedByIds(req.tenantId, ids.slice(offset, offset + limit)),
      total: ids.length, ids: ids.slice(0, 5000),
    });
  } catch (e) { if (!e.statusCode) logger.error('[/api/admin/dokki/candidates]', e.message); sendRouteError(res, e); }
});

// The rounds the screen reads for housing, the round and reception filters and the booking years — the schedule's own
// list (newest first, at most 500, a branch desk's branch only) with who sits in each.
async function dokkiRounds(req) {
  const scope = roundsScopeSql(req);
  const who = req.staffRecord?.id || req.user?.uid || 'admin';
  return cached(`figures:dokki-rounds:${req.tenantId}:${who}`, 15 * 1000, async () => {
    const [rounds] = await pool.query(
      `SELECT id, course_id, reception_id, status FROM daqqi_rounds WHERE tenant_id = ?${scope.sql} ORDER BY created_at DESC LIMIT 500`,
      [req.tenantId, ...scope.params]
    );
    const [seats] = rounds.length ? await pool.query(
      `SELECT da.round_id, da.subscriber_id, da.booked_at FROM daqqi_attendees da
        WHERE da.tenant_id = ? AND da.round_id IN (${rounds.map(() => '?').join(',')})`,
      [req.tenantId, ...rounds.map(round => round.id)]
    ) : [[]];
    const byRound = new Map(rounds.map(round => [round.id, {
      id: round.id, courseId: round.course_id, receptionId: round.reception_id || '',
      finished: String(round.status || '').toLowerCase() === 'finished', attendees: [],
    }]));
    for (const seat of seats) byRound.get(seat.round_id)?.attendees.push({ subscriberId: seat.subscriber_id, bookedAt: ymd(seat.booked_at) });
    return rounds.map(round => byRound.get(round.id));
  });
}

router.get('/api/admin/dokki/clients', requireAuth, requireAdminOrStaff, requirePermission('view_branch_clients'), requireDaqqiAccess, async (req, res) => {
  try {
    const branch = requestedBranch(req);
    const base = staffClientTools.activeClientsBase(req);
    const filters = { ...readFilters(req.query, { dokki: true }), branch: '' };
    const limit = parseLimit(req.query.limit, 24, 500);
    const offset = parseOffset(req.query.offset || 0);
    if (!base) {
      return res.json({ rows: [], total: 0, tabCounts: {}, followCounts: { overdue: 0, today: 0, tomorrow: 0 }, figures: { total: 0, active: 0, finished: 0, paused: 0, today: 0, week: 0, month: 0, remaining: 0, unassigned: 0 } });
    }
    // The branch's clients, those with a course placed in it included (the schedule's branch list).
    const scope = { where: `${base.where} AND ${ownOrPlaced([branch])}`, params: [...base.params, branch, branch] };
    // From each client's facts (lib/clientListFacts.js), worked out for the filters, not the page; only the page is read in full.
    const view = await staffClientTools.scopeView(req, scope, filters, { dokki: { branch, rounds: await dokkiRounds(req) } });
    res.json({
      rows: await staffClientTools.loadShapedByIds(req.tenantId, view.ids.slice(offset, offset + limit)),
      total: view.ids.length, tabCounts: view.tabCounts, followCounts: view.followCounts, figures: view.figures,
      unassignedMatching: view.unassignedMatching, assignedCounts: view.assignedCounts,
    });
  } catch (e) { if (!e.statusCode) logger.error('[/api/admin/dokki/clients]', e.message); sendRouteError(res, e); }
});

// The plans' own «متأخر» counts an instalment past its day, and the plans' days are almost all ahead, so it read 0 while 8.5 million were owed and unpaid for months
// (17 Dec 2026 live test). Beside it the page shows the owner's rule (lib/unpaidClients.js: owes and paid nothing for LATE_DAYS), the figure «تقرير التقادم» shows.
// Read failure leaves it out (null) rather than failing the page.
async function lateOwing(tenantId, branch, today) {
  try {
    const { allOwingClients, silentFor, LATE_DAYS } = require('../../lib/unpaidClients');
    const late = (await allOwingClients(pool, { tenantId, today })).filter(row => (!branch || row.branch === branch) && silentFor(row));
    return { clients: late.length, egp: Math.round(late.reduce((sum, row) => sum + (Number(row.outstanding) || 0), 0)), days: LATE_DAYS };
  } catch (error) {
    logger.warn('[/api/admin/finance/installments] late clients not read:', error.message);
    return null;
  }
}

// «الحسابات» ← «الأقساط» (every branch, or ?branch=): what is owed, counted by the database over all the clients with a plan, and a page of those clients in
// full (?limit=&offset=). The screen added up the plans of the first 500 clients it held.
router.get('/api/admin/finance/installments', requireAuth, requireAdminOrStaff, requirePermission('view_receivables'), async (req, res) => {
  try {
    const branch = req.query.branch ? requestedBranch(req) : (boundBranch(req) || null);
    const base = staffClientTools.activeClientsBase(req);
    if (!base) return res.json({ summary: { byCurrency: [], plans: 0, clients: 0 }, rows: [], total: 0 });
    const limit = parseLimit(req.query.limit, 25, 100);
    const offset = parseOffset(req.query.offset || 0);
    const today = cairoToday();
    const who = req.staffRecord?.id || req.user?.uid || 'admin';
    // held 15 s and dropped by the next write (the `figures:` family, lib/httpApp.js)
    const [summary, ids] = await Promise.all([
      cached(`figures:installments:${req.tenantId}:${branch || 'all'}:${who}:${today}`, 15 * 1000, () => installmentsSummary(pool, req.tenantId, base, branch, today)),
      installmentClientIds(pool, req.tenantId, base, branch, limit, offset),
    ]);
    res.json({ summary, late: await lateOwing(req.tenantId, branch, today), rows: await staffClientTools.loadShapedByIds(req.tenantId, ids), total: summary.clients });
  } catch (e) { if (!e.statusCode) logger.error('[/api/admin/finance/installments]', e.message); sendRouteError(res, e); }
});

// «حسابات الدقي» ← «حسابات المحاضرين»: each lecturer of the branch for a month — every lecture with its basis, rate and fee, the retention lines, the totals and the warnings
// (lib/lecturerAccounts.js). The same instructor_fees rows as the HR panel; read-only, approval stays in HR.
router.get('/api/admin/dokki/lecturer-accounts', requireAuth, requireAdminOrStaff, requirePermission('view_team_dues'), async (req, res) => {
  try {
    const branch = requestedBranch(req);
    const month = Number(req.query.month);
    const year = Number(req.query.year);
    if (!(month >= 1 && month <= 12) || !(year >= 2000 && year <= 2100)) return res.status(400).json({ error: 'شهر أو سنة غير صالحة' });
    // Every held lecture of the branch earns its fee first (lib/instructorPay.js syncBranchLectureFees, 25 Nov 2026), so the month read below counts them.
    await syncBranchLectureFees(pool, { tenantId: req.tenantId, branch, today: cairoToday(), actor: req.staffRecord?.id || null })
      .catch(error => logger.warn('[dokki/lecturer-accounts] held-lecture fees not synced:', error.message));
    res.json(await lecturerAccounts(pool, { tenantId: req.tenantId, year, month, branch, automaticRetention: AUTOMATIC_BONUSES }));
  } catch (e) { if (!e.statusCode) logger.error('[/api/admin/dokki/lecturer-accounts]', e.message); sendRouteError(res, e); }
});

module.exports = router;
