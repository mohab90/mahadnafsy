'use strict';

// «صرف» — paying a person from a cash box (14 Nov 2026, the owner: «زر صرف جنب اسم الموظف ويتحدد صرف من أي خزنة» and, in the accounts, «هو موظف ولا محاضر»).
//
// ONE implementation for the HR employee list and the accounts' payout dialog:
//   employee  what is owed is his APPROVED payroll slip of the month (payroll_items.net_salary of a run that is APPROVED), less what was already paid out for it. It may be
//             paid in parts; never more than the slip, so the same month cannot be paid twice.
//   lecturer  what is owed is his APPROVED teaching fees and retention bonuses of the month (instructor_fees.status 'approved', not yet in a payroll run), paid whole: each one
//             becomes 'paid' and points at the payout.
// The money leaves the box through the box withdrawal that already exists (lib/boxWithdrawals.js: the box's balance is checked, the entry debits 5100 and credits cash 1100,
// the period lock and the idempotency key are honoured), and the payout row links the person, the month and that withdrawal. When the run is later marked PAID it posts only
// what was not paid out here (routes/hr/payroll.js), so the cost is never booked twice.
//
// Everything runs inside the caller's transaction, which holds the tenant's box lock (routes/hr/payouts.js).

const { uuidv4 } = require('./id');
const { nextDisbursementNo } = require('./receiptNumbers');
const { withdraw, voidWithdrawal } = require('./boxWithdrawals');
const { cleanIdempotencyKey } = require('./idempotency');

const SALARY_ACCOUNT = { code: '5100', name: 'رواتب موظفين' };
const PAYEES = ['employee', 'lecturer'];
const round2 = value => Math.round((Number(value) || 0) * 100) / 100;
const fail = (message, code, statusCode = 409) => Object.assign(new Error(message), { statusCode, code });

/** What is owed to one employee for a month: his approved slip, what was paid out of it, what is left. */
async function employeeDue(db, { tenantId, staffId, year, month, lock = false }) {
  const [[slip]] = await db.query(
    `SELECT pi.id AS item_id, pi.payroll_run_id, pi.net_salary, pr.status AS run_status, pr.approved_by, s.name
       FROM payroll_items pi
       JOIN payroll_runs pr ON pr.id = pi.payroll_run_id AND pr.tenant_id = pi.tenant_id
       JOIN staff s ON s.id = pi.staff_id AND s.tenant_id = pi.tenant_id
      WHERE pi.tenant_id = ? AND pi.staff_id = ? AND pr.year = ? AND pr.month = ? AND pr.status IN ('APPROVED', 'PAID')
      ORDER BY pr.status = 'APPROVED' DESC LIMIT 1${lock ? ' FOR UPDATE' : ''}`,
    [tenantId, staffId, year, month]);
  if (!slip) return { payee: 'employee', staffId, year, month, found: false, net: 0, paid: 0, remaining: 0, currency: 'EGP', payable: false, reason: `مفيش مرتب معتمد للموظف ده في شهر ${month}/${year} — HR يحسب المسير ويعتمده الأول` };
  const [[paid]] = await db.query(
    "SELECT COALESCE(SUM(amount), 0) AS total FROM salary_payouts WHERE tenant_id = ? AND payee_type = 'employee' AND payroll_item_id = ? AND voided_at IS NULL", [tenantId, slip.item_id]);
  const net = round2(slip.net_salary);
  const alreadyPaid = round2(paid.total);
  const remaining = slip.run_status === 'APPROVED' ? Math.max(0, round2(net - alreadyPaid)) : 0;
  const reason = slip.run_status === 'PAID' ? 'المسير اتصرف بالكامل مع المسير'
    : remaining <= 0 ? (net > 0 ? 'المرتب اتصرف بالكامل' : 'صافي المرتب صفر') : null;
  return {
    payee: 'employee', staffId, name: slip.name, year, month, found: true, itemId: slip.item_id, runId: slip.payroll_run_id, runStatus: slip.run_status, approvedBy: slip.approved_by,
    net, paid: alreadyPaid, remaining, currency: 'EGP', payable: remaining > 0, reason,
  };
}

/** What is owed to one lecturer for a month, per currency: his approved fees; and what is still waiting for approval. */
async function lecturerDue(db, { tenantId, staffId, year, month, lock = false }) {
  const [fees] = await db.query(
    `SELECT f.id, f.fee_type, f.total_amount, f.currency, f.status, f.approved_by, s.name
       FROM instructor_fees f JOIN staff s ON s.id = f.staff_id AND s.tenant_id = f.tenant_id
      WHERE f.tenant_id = ? AND f.staff_id = ? AND f.period_year = ? AND f.period_month = ? AND f.status IN ('pending', 'approved', 'included_in_payroll', 'paid')${lock ? ' FOR UPDATE' : ''}`,
    [tenantId, staffId, year, month]);
  const sum = status => fees.filter(fee => fee.status === status);
  const byCurrency = {};
  for (const fee of sum('approved')) byCurrency[fee.currency] = round2((byCurrency[fee.currency] || 0) + Number(fee.total_amount));
  const currency = Object.keys(byCurrency)[0] || 'EGP';
  const remaining = round2(byCurrency[currency] || 0);
  return {
    payee: 'lecturer', staffId, name: fees[0]?.name || null, year, month, found: fees.length > 0, currency, byCurrency,
    net: round2(fees.filter(fee => ['approved', 'paid'].includes(fee.status)).reduce((total, fee) => total + Number(fee.total_amount), 0)),
    paid: round2(sum('paid').reduce((total, fee) => total + Number(fee.total_amount), 0)), remaining,
    waitingApproval: round2(sum('pending').reduce((total, fee) => total + Number(fee.total_amount), 0)),
    inPayroll: round2(sum('included_in_payroll').reduce((total, fee) => total + Number(fee.total_amount), 0)),
    approvers: sum('approved').map(fee => fee.approved_by).filter(Boolean),
    feeIds: sum('approved').filter(fee => fee.currency === currency).map(fee => fee.id),
    payable: remaining > 0,
    reason: remaining > 0 ? null : fees.length ? (sum('pending').length ? 'الأتعاب لسه مستنية اعتماد' : sum('included_in_payroll').length ? 'الأتعاب داخلة في مسير الموظف' : 'الأتعاب اتصرفت بالكامل') : 'مفيش أتعاب للمحاضر ده في الشهر ده',
  };
}

const dueOf = (db, input) => (input.payee === 'lecturer' ? lecturerDue(db, input) : employeeDue(db, input));

/**
 * Pay one person from a box. Resolves { id, amount, before, after, journalId, due, repeated? }.
 * input: { payee, staffId, year, month, amount?, method, currency?, idempotencyKey?, force?, note?, date? }
 */
async function paySalary(db, { tenantId, actor = null, actorId = null, today, input }) {
  const payee = PAYEES.includes(input.payee) ? input.payee : null;
  if (!payee) throw fail('اختار موظف ولا محاضر', 'PAYOUT_PAYEE', 400);
  const year = Number(input.year);
  const month = Number(input.month);
  if (!(Number.isInteger(year) && year >= 2000 && year <= 2100 && Number.isInteger(month) && month >= 1 && month <= 12)) throw fail('اختار الشهر', 'PAYOUT_MONTH', 400);
  const staffId = String(input.staffId || '').trim();
  if (!staffId) throw fail(payee === 'employee' ? 'اختار الموظف' : 'اختار المحاضر', 'PAYOUT_STAFF', 400);
  const key = cleanIdempotencyKey(input.idempotencyKey);
  if (key) {
    const [[earlier]] = await db.query('SELECT id, amount, withdrawal_id, journal_entry_id FROM salary_payouts WHERE tenant_id = ? AND idempotency_key = ? LIMIT 1', [tenantId, key]);
    if (earlier) return { id: earlier.id, amount: Number(earlier.amount), journalId: earlier.journal_entry_id, withdrawalId: earlier.withdrawal_id, repeated: true };
  }
  const due = await dueOf(db, { payee, tenantId, staffId, year, month, lock: true });
  if (!due.found) throw fail(due.reason, 'PAYOUT_NOTHING_DUE');
  if (payee === 'employee' && String(due.approvedBy || '') === String(actorId || '')) throw fail('فصل المهام يمنع نفس الشخص من اعتماد المسير وصرفه', 'PAYROLL_SOD');
  // The person who approved a lecturer's fees does not also pay them out (15 Nov 2026), as for a payroll run.
  if (payee === 'lecturer' && actorId && (due.approvers || []).map(String).includes(String(actorId))) throw fail('فصل المهام يمنع نفس الشخص من اعتماد الأتعاب وصرفها', 'PAYROLL_SOD');
  if (!due.payable) throw fail(`${due.reason}${due.paid > 0 ? ` (اتصرف ${due.paid} من ${due.net})` : ''}`, 'PAYOUT_NOTHING_DUE');
  const typed = input.amount === undefined || input.amount === null || input.amount === '' ? due.remaining : round2(input.amount);
  if (!(typed > 0)) throw fail('اكتب مبلغ صحيح', 'PAYOUT_AMOUNT', 400);
  if (typed > due.remaining + 0.001) throw fail(`المبلغ أكبر من المتبقي (${due.remaining}). اتصرف قبل كده ${due.paid} من ${due.net}.`, 'PAYOUT_EXCEEDS');
  // Fees are paid whole: each becomes «paid», so a part of them cannot be said.
  if (payee === 'lecturer' && Math.abs(typed - due.remaining) > 0.001) throw fail(`أتعاب المحاضر بتتصرف كلها مرة واحدة: ${due.remaining}`, 'PAYOUT_WHOLE');
  const currency = String(input.currency || due.currency).toUpperCase();
  if (currency !== due.currency) throw fail(`المستحق بعملة ${due.currency} والخزنة بعملة ${currency}`, 'PAYOUT_CURRENCY', 400);
  const id = uuidv4();
  await db.query(
    "INSERT IGNORE INTO tenant_chart_of_accounts (tenant_id, code, name, type) VALUES (?, ?, ?, 'expense')", [tenantId, SALARY_ACCOUNT.code, SALARY_ACCOUNT.name]);
  const label = payee === 'employee' ? 'مرتب' : 'أتعاب محاضر';
  const note = `${label} ${due.name || staffId} — ${month}/${year}${input.note ? ` — ${String(input.note).slice(0, 200)}` : ''}`;
  const taken = await withdraw(db, {
    tenantId, actor, today,
    input: { kind: 'expense', accountCode: SALARY_ACCOUNT.code, method: input.method, currency, amount: typed, note, date: input.date, force: input.force === true, forceReason: input.forceReason, idempotencyKey: key },
  });
  await db.query(
    `INSERT INTO salary_payouts
       (id, tenant_id, payee_type, staff_id, payroll_run_id, payroll_item_id, period_month, period_year, amount, currency, box_method, withdrawal_id, journal_entry_id, idempotency_key, note, paid_by, disbursement_no)
     VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
    [id, tenantId, payee, staffId, due.runId || null, due.itemId || null, month, year, typed, currency, String(input.method || '').trim(), taken.id, taken.journalId || null, key, note.slice(0, 500), actor ? String(actor).slice(0, 255) : null, await nextDisbursementNo(db, { tenantId })]);
  if (payee === 'lecturer') {
    const [marked] = await db.query(
      `UPDATE instructor_fees SET status = 'paid', paid_by = ?, paid_at = NOW(), payout_id = ?
        WHERE tenant_id = ? AND id IN (?) AND status = 'approved'`, [actorId || actor, id, tenantId, due.feeIds]);
    if (marked.affectedRows !== due.feeIds.length) throw fail('أتعاب المحاضر اتغيّرت أثناء الصرف — جرّب تاني', 'PAYOUT_CHANGED');
  }
  return { id, amount: typed, before: taken.before, after: taken.after, journalId: taken.journalId, withdrawalId: taken.id, due };
}

/** Take a payout back: the withdrawal is voided (its entry reversed, the money back in the box) and the fees it paid are approved again. */
async function voidSalaryPayout(db, { tenantId, id, actor = null, today }) {
  const [[payout]] = await db.query('SELECT * FROM salary_payouts WHERE tenant_id = ? AND id = ? LIMIT 1 FOR UPDATE', [tenantId, id]);
  if (!payout) throw fail('الصرف ده مش موجود', 'PAYOUT_MISSING', 404);
  if (payout.voided_at) throw fail('الصرف ده اتلغى قبل كده', 'PAYOUT_VOIDED');
  if (payout.payee_type === 'employee' && payout.payroll_run_id) {
    const [[run]] = await db.query('SELECT status FROM payroll_runs WHERE tenant_id = ? AND id = ? LIMIT 1', [tenantId, payout.payroll_run_id]);
    if (run?.status === 'PAID') throw fail('المسير اتصرف بالكامل — مينفعش يتلغى صرف جزء منه', 'PAYOUT_RUN_PAID');
  }
  const result = await voidWithdrawal(db, { tenantId, id: payout.withdrawal_id, actor, today });
  await db.query('UPDATE salary_payouts SET voided_at = NOW(), voided_by = ? WHERE tenant_id = ? AND id = ?', [actor ? String(actor).slice(0, 255) : null, tenantId, id]);
  if (payout.payee_type === 'lecturer') {
    await db.query("UPDATE instructor_fees SET status = 'approved', paid_by = NULL, paid_at = NULL, payout_id = NULL WHERE tenant_id = ? AND payout_id = ? AND status = 'paid'", [tenantId, id]);
  }
  return { id, ...result };
}

module.exports = { SALARY_ACCOUNT, employeeDue, lecturerDue, paySalary, voidSalaryPayout };
