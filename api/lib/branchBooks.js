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
const { canonicalChannel, INVISIBLE, isDokkiVisa } = require('./paymentChannels');
const { isDokkiCashBox } = require('./paymentApprovalPolicy');
const { MANAGER_ROLES, PHYSICAL_BRANCHES } = require('./physicalBranches');

const PHYSICAL_BRANCH_OF_ROLE = Object.fromEntries(Object.values(PHYSICAL_BRANCHES).map(branch => [branch.managerRole, branch.key]));

const COURSE_MONEY = "(p.payment_type IS NULL OR UPPER(p.payment_type) <> 'CERTIFICATE')";
const PAYMENT_EGP = "COALESCE(p.amount_egp, CASE WHEN p.currency = 'EGP' THEN p.amount ELSE 0 END)";
const EXPENSE_EGP = "COALESCE(e.amount_egp, IF(e.currency = 'EGP', e.amount, 0))";
const num = value => Math.round((Number(value) || 0) * 100) / 100;
const fold = value => String(value ?? '').replace(INVISIBLE, ' ').replace(/[إأآ]/g, 'ا').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();
const DIGITS = /^\d+$/;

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

/** Whether `box` ({ method, currency }) is one a branch manager may pay from: his branch's own cash or visa box, in pounds. Everyone else: every box. */
function ownBranchBoxOnly(req, box) {
  const branch = managerBranch(req);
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
  DAQQI: { cash: 'خزنة الدقي', visa: 'فيزا الدقي' },
  TAGAMOA: { cash: 'كاش التجمع', visa: 'فيزا التجمع' },
};

// 25 Nov 2026, the owner: «خزنة الإداري» (a box of its own) showed in the Dokki manager's accounts, because every «خزنة …» was read as the desk's cash. It no longer is
// (lib/paymentChannels.js), so it is neither shown nor counted here. Two listed spellings of the desk's own cash still add up into one, named by the one that says the branch.
const namesBranch = (branch, method) => fold(method).includes(fold(PHYSICAL_BRANCHES[branch].label));

async function boxesOf(tenantId, branch) {
  const found = { cash: null, visa: null };
  const { boxes } = await listBoxes(pool, { tenantId });
  for (const box of boxes) {
    const kind = box.currency === 'EGP' ? boxKind(branch, box.method) : null;
    if (!kind) continue;
    const method = found[kind] && namesBranch(branch, found[kind].method) ? found[kind].method : box.method;
    found[kind] = { method, balance: num((found[kind]?.balance || 0) + box.balance) };
  }
  for (const kind of ['cash', 'visa']) if (!found[kind]) found[kind] = { method: FALLBACK_BOX[branch][kind], balance: 0 };
  return found;
}

/**
 * A payment a branch manager records goes into one of her branch's boxes: its cash, its visa, or a Vodafone Cash / InstaPay box (the wallets the branch takes money on).
 * Any other box — «خزنة الإداري», a bank, a riyal box — is refused in Arabic. Everyone else is not bound here (the registered-box rule still holds for all).
 */
function assertBranchPaymentBox(req, method) {
  const branch = managerBranch(req);
  if (!branch || !method || ownBox(branch, method)) return;
  const error = new Error(`«${method}» مش من خزن فرع ${PHYSICAL_BRANCHES[branch].label} — سجّل الدفعة في خزنة الفرع أو فيزا الفرع أو فودافون كاش أو إنستاباي`);
  error.status = 403;
  error.statusCode = 403;
  error.code = 'BRANCH_MANAGER_OWN_BOX_ONLY';
  throw error;
}

/**
 * The periods the branch screen filters by (25 Nov 2026: «اليوم / أمس / الأسبوع / آخر 15 يوم / الشهر»), as Cairo days worked out here, never by the browser's clock:
 * { key, label, from, to } with both days included. «الأسبوع» is the last seven days with today, «آخر 15 يوم» fifteen, «الشهر» the Cairo month so far.
 */
const PERIODS = [['today', 'اليوم'], ['yesterday', 'أمس'], ['week', 'الأسبوع'], ['d15', 'آخر 15 يوم'], ['month', 'الشهر']];
function periodBounds(key = 'month', today = cairoToday()) {
  const label = (PERIODS.find(([name]) => name === key) || [])[1];
  if (!label) throw Object.assign(new Error('الفترة لازم تكون: اليوم أو أمس أو الأسبوع أو آخر 15 يوم أو الشهر'), { statusCode: 400 });
  const from = { today, yesterday: addDaysToDateOnly(today, -1), week: addDaysToDateOnly(today, -6), d15: addDaysToDateOnly(today, -14), month: `${today.slice(0, 7)}-01` }[key];
  const to = key === 'yesterday' ? from : today;
  return { key, label, from, to, start: cairoDayStartUtc(from), end: cairoDayStartUtc(addDaysToDateOnly(to, 1)) };
}
const allPeriods = (today = cairoToday()) => PERIODS.map(([key]) => {
  const { label, from, to } = periodBounds(key, today);
  return { key, label, from, to };
});

// The branch's own payments: filed under the branch and the client in it (as the month and the boxes report read them).
const BRANCH_PAYMENTS = `FROM payments p LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
  WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.branch_id = ? AND (s.id IS NULL OR s.branch_id = p.branch_id)`;

/** A box of the branch: its cash, its visa, or a Vodafone Cash / InstaPay box. */
const ownBox = (branch, method) => Boolean(method) && Boolean(boxKind(branch, method) || walletOf(method));

/** Which wallet a payment's box is — 'vodafone' (every «فودافون كاش ####»), 'instapay' (every InstaPay box) — by the one spelling rule, or null. */
function walletOf(method) {
  const channel = canonicalChannel(method);
  if (channel.startsWith('فودافون كاش')) return 'vodafone';
  if (channel.startsWith('انستا باي')) return 'instapay';
  return null;
}

/**
 * «دخل فودافون كاش» / «دخل إنستاباي»: what the branch took into its Vodafone Cash boxes and its InstaPay boxes in a period. The figure is the confirmed money; what still
 * waits for the accounts' review is given beside it, so the figure never counts unchecked money and the manager still sees it is there.
 */
async function walletIncome(tenantId, branch, period) {
  const [rows] = await pool.query(
    `SELECT p.payment_method AS method, p.status, COUNT(*) AS n, COALESCE(SUM(${PAYMENT_EGP}), 0) AS egp ${BRANCH_PAYMENTS}
        AND p.status IN ('paid', 'pending') AND p.amount > 0 AND p.date >= ? AND p.date < ? GROUP BY p.payment_method, p.status`,
    [tenantId, branchIdForBranch(branch), period.start, period.end]);
  const blank = () => ({ total: 0, count: 0, pending: 0, pendingCount: 0 });
  const wallets = { vodafone: blank(), instapay: blank() };
  for (const row of rows) {
    const wallet = wallets[walletOf(row.method)];
    if (!wallet) continue;
    if (row.status === 'paid') {
      wallet.total = num(wallet.total + Number(row.egp));
      wallet.count += Number(row.n);
    } else {
      wallet.pending = num(wallet.pending + Number(row.egp));
      wallet.pendingCount += Number(row.n);
    }
  }
  return wallets;
}

const STATUSES = new Set(['paid', 'pending', 'all']);

/**
 * «الإيرادات» of the branch screen: the branch's payments in a period, newest first, with their own filters (search, box, status) and the server's totals. The box filter is
 * by the box as the screens name it, so every spelling of one box is that box.
 * @returns {Promise<{ period, total, totals: { egp, count }, boxes: { method, count }[], rows: object[] }>}
 */
async function branchIncome(tenantId, branch, { period: periodKey = 'month', search = '', box = '', status = 'paid', page = 1, limit = 50 } = {}) {
  const period = periodBounds(periodKey);
  const wanted = STATUSES.has(status) ? status : 'paid';
  const size = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const offset = (Math.max(Number(page) || 1, 1) - 1) * size;
  const params = [tenantId, branchIdForBranch(branch), period.start, period.end];
  let where = ' AND p.date >= ? AND p.date < ? AND p.amount > 0';
  if (wanted === 'all') where += " AND p.status IN ('paid', 'pending')";
  else {
    where += ' AND p.status = ?';
    params.push(wanted);
  }
  const q = String(search || '').trim().slice(0, 100);
  if (q) {
    const like = `%${q}%`;
    const digits = q.replace(/^#/, '');
    const numbered = DIGITS.test(digits);
    where += ` AND (s.name LIKE ? OR s.client_code LIKE ? OR s.phone LIKE ? OR p.transaction_id LIKE ? OR p.item_title LIKE ?${numbered ? ' OR p.receipt_no = ? OR p.payment_no = ?' : ''})`;
    params.push(like, like, like, like, like);
    if (numbered) params.push(Number(digits), Number(digits));
  }
  const [methods] = await pool.query(`SELECT p.payment_method AS method, COUNT(*) AS n ${BRANCH_PAYMENTS}${where} GROUP BY p.payment_method`, params);
  const byBox = new Map();
  // Only the branch's own boxes (its cash, its visa, the wallets): a payment filed under the branch into another box («خزنة الإداري») is not shown to her.
  for (const row of methods.filter(entry => ownBox(branch, entry.method))) {
    const name = canonicalChannel(row.method);
    if (!byBox.has(name)) byBox.set(name, { method: name, count: 0, spellings: [] });
    const entry = byBox.get(name);
    entry.count += Number(row.n);
    entry.spellings.push(row.method);
  }
  let boxWhere = '';
  const boxParams = [];
  {
    const spellings = box ? (byBox.get(String(box))?.spellings || []) : [...byBox.values()].flatMap(entry => entry.spellings);
    const named = spellings.filter(value => value !== null);
    const parts = [named.length ? `p.payment_method IN (${named.map(() => '?').join(',')})` : null, spellings.includes(null) ? 'p.payment_method IS NULL' : null].filter(Boolean);
    boxWhere = parts.length ? ` AND (${parts.join(' OR ')})` : ' AND 1 = 0';
    boxParams.push(...named);
  }
  const all = [...params, ...boxParams];
  const [[[totals]], [rows]] = await Promise.all([
    pool.query(`SELECT COUNT(*) AS n, COALESCE(SUM(${PAYMENT_EGP}), 0) AS egp ${BRANCH_PAYMENTS}${where}${boxWhere}`, all),
    pool.query(
      `SELECT p.id, p.date, p.amount, p.currency, ${PAYMENT_EGP} AS egp, p.payment_method AS method, p.status, p.payment_type, p.receipt_no, p.payment_no, p.item_title,
              p.subscriber_id, s.name AS client_name, s.client_code, COALESCE(p.staff_name, '') AS staff_name
         ${BRANCH_PAYMENTS}${where}${boxWhere} ORDER BY p.date DESC, p.id DESC LIMIT ? OFFSET ?`, [...all, size, offset]),
  ]);
  return {
    period: { key: period.key, label: period.label, from: period.from, to: period.to },
    total: Number(totals.n) || 0,
    totals: { egp: num(totals.egp), count: Number(totals.n) || 0 },
    boxes: [...byBox.values()].map(({ method, count }) => ({ method, count })).sort((a, b) => b.count - a.count),
    rows: rows.map(row => ({
      id: row.id, date: row.date, amount: num(row.amount), currency: row.currency, egp: num(row.egp), box: canonicalChannel(row.method), status: row.status,
      certificate: String(row.payment_type || '').toUpperCase() === 'CERTIFICATE', number: row.receipt_no ?? row.payment_no ?? null, item: row.item_title || '',
      client: { id: row.subscriber_id, name: row.client_name || '', code: row.client_code || '' }, by: row.staff_name,
    })),
  };
}

/** The first day of the Cairo month `today` is in, and of the one after it. */
function monthBounds(today = cairoToday()) {
  const from = `${today.slice(0, 7)}-01`;
  const next = `${addDaysToDateOnly(from, 31).slice(0, 7)}-01`;
  return { month: today.slice(0, 7), from, next, start: cairoDayStartUtc(from), end: cairoDayStartUtc(next) };
}

/** The branch's two boxes and its current month: { branch, month, boxes, bookings, received, certificates, expenses }. */
async function branchMonthSummary(tenantId, branch, { period: periodKey = 'month' } = {}) {
  const branchId = branchIdForBranch(branch);
  const { month, from, next, start, end } = monthBounds();
  const period = periodBounds(periodKey);
  const [[paid], [[spent]], boxes, wallets] = await Promise.all([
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
    walletIncome(tenantId, branch, period),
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
    // The chosen period (the wallets' figures are of it) and every period's days, so the screen's expense filter uses the server's Cairo days too.
    period: { key: period.key, label: period.label, from: period.from, to: period.to },
    periods: allPeriods(),
    wallets,
  };
}

module.exports = {
  allPeriods, assertBranchPaymentBox, assertOwnBranchBox, boxKind, branchIncome, branchMonthSummary, isBranchManager, monthBounds, ownBranchBoxOnly, periodBounds, refuseBranchManagers, walletOf,
};
