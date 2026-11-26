'use strict';

/**
 * «حسابات الفرع» for the branch manager (22 Nov 2026, the owner: «عندهم صلاحيات كتير وده غلط»). The Dokki and Tagamoa managers no longer open the accounts: what they have is their
 * branch's cash box and visa box, and their branch's CURRENT MONTH — bookings, course money received, expenses — all worked out here, scoped to the branch, on Cairo month bounds.
 * Course money and certificate money are kept apart (a certificate is not a course), as on every other money screen. The approval of payments and transfers is refused to the role.
 */

const { pool } = require('./db');
const { addDaysToDateOnly, cairoDayStartUtc, cairoToday } = require('./dates');
const { branchIdForBranch } = require('./branches');
const { listBoxes } = require('./boxBalances');
const { canonicalChannel, isDokkiVisa } = require('./paymentChannels');
const { isDokkiCashBox } = require('./paymentApprovalPolicy');
const { MANAGER_ROLES, PHYSICAL_BRANCHES } = require('./physicalBranches');

const PHYSICAL_BRANCH_OF_ROLE = Object.fromEntries(Object.values(PHYSICAL_BRANCHES).map(branch => [branch.managerRole, branch.key]));

const COURSE_MONEY = "(p.payment_type IS NULL OR UPPER(p.payment_type) <> 'CERTIFICATE')";
const PAYMENT_EGP = "COALESCE(p.amount_egp, CASE WHEN p.currency = 'EGP' THEN p.amount ELSE 0 END)";
const EXPENSE_EGP = "COALESCE(e.amount_egp, IF(e.currency = 'EGP', e.amount, 0))";
const num = value => Math.round((Number(value) || 0) * 100) / 100;

/** Whether the signed-in account is a branch manager (Dokki or Tagamoa) — the owner's accounts are never one. */
const isBranchManager = req => !req.isSuperAdmin && MANAGER_ROLES.includes(String(req.staffRecord?.role || '').toUpperCase());

/** Route guard: a branch manager is refused whatever his grid says (the link-and-approve of payments, bookings and transfers is not his). */
function refuseBranchManagers(req, res, next) {
  if (isBranchManager(req)) return res.status(403).json({ error: 'الاعتماد والربط مش من صلاحياتك', code: 'BRANCH_MANAGER_NO_APPROVAL' });
  return next();
}

const WALLET_OR_BANK = /انستا|insta|فود|vodafone|اورانج|orange|اتصالات|etisalat|محفظ|wallet|بنك|bank|تحويل|transfer/i;
const CARD = /فيزا|visa|بطاق|card|ماكين|\bpos\b/i;

/** 'cash' or 'visa' when `method` is that box of the branch, else null: Dokki's by the desk's own rules, Tagamoa's by a box that carries its name. */
function boxKind(branch, method) {
  if (branch === 'DAQQI') return isDokkiCashBox(method) ? 'cash' : (isDokkiVisa(method) ? 'visa' : null);
  const name = canonicalChannel(method);
  if (!name.includes(PHYSICAL_BRANCHES.TAGAMOA.label)) return null;
  if (CARD.test(name)) return 'visa';
  return WALLET_OR_BANK.test(name) ? null : 'cash';
}

/** The branch a manager is confined to, or null (the owner's and every other role's). */
const managerBranch = req => (isBranchManager(req) ? PHYSICAL_BRANCH_OF_ROLE[String(req.staffRecord.role).toUpperCase()] : null);

/**
 * Whether `box` ({ method, currency }) is one a branch's account may pay from: his branch's own cash or visa box, in pounds — the branch manager, and since 26 Nov
 * 2026 any account placed in one branch (an accountant with data scope «branch:DAQQI» was offered «خزنة الإداري» and every other box). Everyone else: every box.
 */
function ownBranchBoxOnly(req, box) {
  const branch = managerBranch(req) || require('./physicalBranches').boundBranch(req);
  return !branch || (box.currency === 'EGP' && !!boxKind(branch, box.method));
}

/** Refuses, in Arabic, an expense a branch manager would pay from a box that is not his branch's own (the owner's accounts and other roles are not bound). */
function assertOwnBranchBox(req, method, currency) {
  if (ownBranchBoxOnly(req, { method, currency })) return;
  const error = new Error('المصروف بيتصرف من خزنة فرعك بس (الكاش أو الفيزا)');
  error.status = 403;
  error.statusCode = 403;
  error.code = 'BRANCH_MANAGER_OWN_BOX_ONLY';
  throw error;
}

const FALLBACK_BOX = {
  DAQQI: { cash: 'خزنة الدقي - كاش', visa: 'فيزا الدقي' },
  TAGAMOA: { cash: 'كاش التجمع', visa: 'فيزا التجمع' },
};

async function boxesOf(tenantId, branch) {
  const found = { cash: null, visa: null };
  const { boxes } = await listBoxes(pool, { tenantId });
  for (const box of boxes) {
    const kind = box.currency === 'EGP' ? boxKind(branch, box.method) : null;
    if (kind) found[kind] = { method: box.method, balance: num((found[kind]?.balance || 0) + box.balance) };
  }
  for (const kind of ['cash', 'visa']) if (!found[kind]) found[kind] = { method: FALLBACK_BOX[branch][kind], balance: 0 };
  return found;
}

/** The first day of the Cairo month `today` is in, and of the one after it. */
function monthBounds(today = cairoToday()) {
  const from = `${today.slice(0, 7)}-01`;
  const next = `${addDaysToDateOnly(from, 31).slice(0, 7)}-01`;
  return { month: today.slice(0, 7), from, next, start: cairoDayStartUtc(from), end: cairoDayStartUtc(next) };
}

/** The branch's two boxes and its current month: { branch, month, boxes, bookings, received, certificates, expenses }. */
async function branchMonthSummary(tenantId, branch) {
  const branchId = branchIdForBranch(branch);
  const { month, from, next, start, end } = monthBounds();
  const [[paid], [[spent]], boxes] = await Promise.all([
    // A branch's money is its own clients' money: the payment filed under the branch and the client in it (as the boxes report reads it).
    pool.query(
      `SELECT ${COURSE_MONEY} AS course,
              SUM(CASE WHEN ${COURSE_MONEY} AND p.is_installment = 0 AND p.amount > 0 THEN 1 ELSE 0 END) AS bookings,
              SUM(CASE WHEN p.amount > 0 THEN 1 ELSE 0 END) AS payments, COALESCE(SUM(${PAYMENT_EGP}), 0) AS egp
         FROM payments p LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
        WHERE p.tenant_id = ? AND p.status = 'paid' AND p.deleted_at IS NULL AND p.branch_id = ? AND (s.id IS NULL OR s.branch_id = p.branch_id)
          AND p.date >= ? AND p.date < ? GROUP BY 1`, [tenantId, branchId, start, end]),
    pool.query(
      `SELECT COALESCE(SUM(${EXPENSE_EGP}), 0) AS egp, COUNT(*) AS n FROM expenses e
        WHERE e.tenant_id = ? AND e.deleted_at IS NULL AND e.branch_id = ? AND e.date >= ? AND e.date < ?`, [tenantId, branchId, start, end]),
    boxesOf(tenantId, branch),
  ]);
  const course = paid.find(row => Number(row.course) === 1) || {};
  const certificate = paid.find(row => Number(row.course) !== 1) || {};
  return {
    branch,
    branchLabel: PHYSICAL_BRANCHES[branch].label,
    month,
    from,
    to: addDaysToDateOnly(next, -1),
    boxes,
    bookings: { count: Number(course.bookings) || 0 },
    received: { total: num(course.egp), count: Number(course.payments) || 0 },
    certificates: { total: num(certificate.egp), count: Number(certificate.payments) || 0 },
    expenses: { total: num(spent.egp), count: Number(spent.n) || 0 },
  };
}

module.exports = { assertOwnBranchBox, boxKind, ownBranchBoxOnly, branchMonthSummary, isBranchManager, monthBounds, refuseBranchManagers };
