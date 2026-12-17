'use strict';
const { isCollectionJob } = require('../constants/permissions');

const { isCashMethod } = require('./incomingTransfers');
const { canonicalChannel, CASH_BOX, isDokkiVisa } = require('./paymentChannels');
const { hasPermission } = require('../constants/permissions');

/**
 * Who may accept a payment outright, and who has to tie it to a transfer first.
 *
 * The manager accepts. Everybody else who holds the financial permission — the
 * accountant, the Dokki manager, the online manager — confirms a payment against
 * the transfer that brought the money («🔗 ربط»), because their sign-off is what
 * says the money arrived and a bank or wallet transfer is the proof of it. Cash is
 * counted, not transferred (lib/incomingTransfers.js isCashMethod), so it has
 * nothing to link.
 *
 * Held here so the orders route and the payments route cannot drift apart: this
 * was enforced for one recorder's role, in one of the two.
 */
// 19 Nov 2026, «خدمة العملاء تشوف ربط ورفض وتعديل بس»: customer service no longer accepts outright (it did from 2 Nov) — it confirms a payment by
// linking the transfer that brought it, whatever the box.
const DIRECT_APPROVER_ROLES = new Set(['admin', 'manager']);

function approverRoleOf(req) {
  return String(req?.staffRecord?.role || '').toLowerCase();
}

/** True when this caller must supply a transfer to approve a payment made by `method`. */
function mustLinkTransfer(req, method) {
  if (req?.isSuperAdmin) return false;
  if (DIRECT_APPROVER_ROLES.has(approverRoleOf(req))) return false;
  if (approverRoleOf(req) === 'support') return true;
  // A card at the Dokki desk has no transfer to tie it to.
  return !isCashMethod(method) && !isDokkiVisa(method);
}

const TRANSFER_REQUIRED = Object.freeze({
  status: 400,
  body: { error: 'اربط الدفعة بالتحويل اللي وصل قبل الاعتماد', code: 'TRANSFER_REQUIRED' },
});

// 14 Nov 2026, «ازاي مدير الدقي بيرفع أي دفعة تتقبل وتتأكد أوتوماتيك؟ لازم المحاسب أو خدمة العملاء اللي يأكدها. اللي بيتأكد أوتوماتيك فقط هو اللي خزنة الدقي الكاش».
//
// The rule, in one place:
//   - a payment taken into the Dokki cash box (خزنة الدقي - كاش) is confirmed as it is entered, by whoever at a desk takes the cash;
//   - every other payment — whatever the method (Instapay, a transfer, a card, a wallet, another box) and whoever types it, a branch manager, an admin or the
//     owner included — is stored as waiting, and is confirmed by the accountant or customer service (the owner's own accounts keep that power too);
//   - nobody confirms a payment they recorded.
const CONFIRMER_ROLES = new Set(['admin', 'manager', 'accountant', 'support']);
// The roles that hold the cash: the desk, the branch and online managers, the accounts. A rep's cash waits for the accounts like any other payment of theirs.
const CASH_TAKER_ROLES = new Set([
  'admin', 'manager', 'accountant', 'support', 'online_manager', 'sales_collection_manager',
  'daqqi_manager', 'tagamoa_manager', 'reception_daqqi', 'reception_tagamoa',
]);

/** True when `method` is the Dokki cash box (every spelling the desk has typed for it: «كاش», «نقدي», «خزنة الدقي»…). */
const isDokkiCashBox = method => canonicalChannel(method) === CASH_BOX;

/**
 * 19 Nov 2026, «خزنة الدقي وفيزا الدقي بس هما اللي بيتأكدوا على طول. أي انستا باي أو فودافون كاش يروح للمراجعة والربط»: the two boxes counted
 * at the Dokki desk — its cash and its card machine. Everything else is a transfer, checked against what arrived.
 */
const isDeskBox = method => isDokkiCashBox(method) || isDokkiVisa(method);

// The owner's powers (the owner and an ADMIN account, middleware/auth.js holdsOwnerPowers) act alone (17 Dec 2026, the owner: «موضوع ان الادمن بيدخل حاجه وغيره لازم يقبلها دا سخيف افتح صلاحيات الادمن بالكامل»): what they record is
// confirmed as they record it, and they confirm what they recorded. Required here, not at the top: middleware/auth pulls in half of lib/.
// Only a request the auth middleware marked as the owner's or an administrator's is asked (an owner's always is).
const actsAlone = req => Boolean(req?.isSuperAdmin) && require('../middleware/auth').holdsOwnerPowers(req);

/** Does a payment this caller records into `method` become confirmed as it is entered? The Dokki cash box and the Dokki visa do; anything the owner's powers record does. */
function confirmsOnEntry(req, method) {
  if (actsAlone(req)) return true;
  if (!isDeskBox(method)) return false;
  return Boolean(req?.isSuperAdmin) || CASH_TAKER_ROLES.has(approverRoleOf(req));
}

/** The status a recorded payment is stored with, given the one asked for. A payment asked as anything but «paid» stays as asked. */
function entryStatus(req, method, requested = 'paid') {
  const asked = String(requested).toLowerCase();
  return asked === 'paid' && !confirmsOnEntry(req, method) ? 'pending' : asked;
}

/**
 * May this caller confirm a payment waiting in `method`? The accountant, customer service and the owner's accounts, for any box; a manager who holds the
 * financial permission only where cash is counted — never a transfer, a wallet or a card.
 */
function mayConfirm(req, method) {
  if (req?.isSuperAdmin) return true;
  if (CONFIRMER_ROLES.has(approverRoleOf(req))) return true;
  return isDeskBox(method) && !isCollectionJob(approverRoleOf(req)) && hasPermission(req?.staffRecord, 'manage_financial');
}

const CONFIRM_ROLE_REQUIRED = Object.freeze({
  status: 403,
  body: { error: 'تأكيد الدفعات غير النقدية شغل المحاسب أو خدمة العملاء', code: 'CONFIRM_ROLE_REQUIRED' },
});
const SELF_CONFIRM = Object.freeze({
  status: 403,
  body: { error: 'مينفعش تأكد دفعة انت اللي سجلتها', code: 'PAYMENT_SELF_APPROVAL' },
});

/**
 * Did the caller record this payment? By the staff id it carries, or by the name the audit trail kept when it was created: an owner's or a manager's entry
 * carries no staff id (or the id of the member of staff it was credited to), and only the trail says who typed it.
 */
async function recordedByCaller(db, req, { tenantId, paymentId, staffId = null }) {
  const me = String(req?.staffRecord?.id || '');
  if (me && staffId && String(staffId) === me) return true;
  const names = [req?.user?.email, req?.user?.uid].filter(Boolean).map(String);
  if (!names.length || !paymentId) return false;
  const [rows] = await db.query(
    `SELECT 1 FROM payment_audit_log WHERE tenant_id=? AND payment_id=? AND action='create' AND actor IN (${names.map(() => '?').join(',')}) LIMIT 1`,
    [tenantId, paymentId, ...names]);
  return rows.length > 0;
}

/** The refusal ({ status, body }) for confirming this waiting payment, or null when the caller may. */
async function confirmRefusal(db, req, { tenantId, paymentId, staffId = null, method }) {
  if (!mayConfirm(req, method)) return CONFIRM_ROLE_REQUIRED;
  if (!actsAlone(req) && await recordedByCaller(db, req, { tenantId, paymentId, staffId })) return SELF_CONFIRM;
  return null;
}

/** recordedByCaller for a page of payments at once: the ids among `rows` ({ id, staff_id }) that this caller recorded — one query, not one per row. */
async function paymentsRecordedByCaller(db, req, { tenantId, rows }) {
  const me = String(req?.staffRecord?.id || '');
  const mine = new Set(rows.filter(row => me && row.staff_id && String(row.staff_id) === me).map(row => String(row.id)));
  const names = [req?.user?.email, req?.user?.uid].filter(Boolean).map(String);
  const ids = rows.map(row => String(row.id)).filter(id => !mine.has(id));
  if (!names.length || !ids.length) return mine;
  const [found] = await db.query(
    `SELECT DISTINCT payment_id FROM payment_audit_log WHERE tenant_id=? AND action='create' AND payment_id IN (${ids.map(() => '?').join(',')}) AND actor IN (${names.map(() => '?').join(',')})`,
    [tenantId, ...ids, ...names]);
  for (const row of found) mine.add(String(row.payment_id));
  return mine;
}

module.exports = {
  mustLinkTransfer, approverRoleOf, DIRECT_APPROVER_ROLES, TRANSFER_REQUIRED,
  CONFIRMER_ROLES, CASH_TAKER_ROLES, isDokkiCashBox, isDeskBox, confirmsOnEntry, entryStatus, mayConfirm, confirmRefusal, recordedByCaller, paymentsRecordedByCaller, CONFIRM_ROLE_REQUIRED, SELF_CONFIRM,
};
