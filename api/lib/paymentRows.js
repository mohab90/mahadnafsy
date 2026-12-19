'use strict';
// The only place a row is added to payments (19 Dec 2026). Eleven doors each wrote their own INSERT and their own share of the rules: the desk and the instalments looked at
// the date, an account's first payment and the import did not; the import's cash took no receipt number. What every payment must be is checked here, and its number in the
// institute's sequence is given here (lib/receiptNumbers.js). Who may record one, on what course and at what price stays with each door.
// tests/oneWriterPerTable.test.js fails when another file inserts one.

const { cairoToday, isValidDateOnly } = require('./dates');
const { moneyDateAhead } = require('./paymentDateWindow');
const { stampPaymentNumber } = require('./receiptNumbers');
const { RuleRefusal } = require('./ruleRefusal');

const CURRENCIES = new Set(['EGP', 'SAR', 'USD']);
const STATUSES = new Set(['paid', 'pending', 'failed']);

/** A payment's day as it is written: YYYY-MM-DD, Cairo's. A caller holding an instant turns it into its Cairo day first (lib/dates.js cairoDayOf). */
function assertPaymentRow(row) {
  for (const key of ['id', 'tenant_id', 'payment_type', 'status']) if (!row[key]) throw new Error(`payment row without ${key}`);
  if (!STATUSES.has(row.status)) throw new Error(`unknown payment status ${row.status}`);
  const amount = Number(row.amount);
  // Money in is above zero. Below zero is a refund and says so; a zero row is only the placeholder of an enrolment with no payment, which counts as nothing.
  const refund = row.source === 'refund';
  if (!Number.isFinite(amount) || (refund ? amount >= 0 : row.status === 'failed' ? amount < 0 : amount <= 0)) {
    throw new RuleRefusal({ error: 'مبلغ الدفعة مش صحيح', code: 'PAYMENT_AMOUNT_INVALID' }, 400);
  }
  if (!CURRENCIES.has(row.currency)) throw new RuleRefusal({ error: 'عملة الدفعة لازم تكون جنيه أو ريال أو دولار', code: 'PAYMENT_CURRENCY_INVALID' }, 400);
  if (!isValidDateOnly(row.date)) throw new RuleRefusal({ error: 'تاريخ الدفعة مش صحيح', code: 'PAYMENT_DATE_INVALID' }, 400);
  const ahead = moneyDateAhead(row.date, cairoToday());
  if (ahead) throw new RuleRefusal(ahead, 400);
}

/**
 * Adds one payment, inside the caller's transaction.
 * @param {object} row column -> value (created_at is the database's)
 * @param {{ onceByReference?: boolean }} options onceByReference: a row already there is left, and the answer is null (the renewals job runs again)
 * @returns {Promise<null | { id: string, number: number|null }>} its number in the institute's sequence once it is paid
 */
async function insertPayment(conn, row, { onceByReference = false } = {}) {
  assertPaymentRow(row);
  const columns = Object.keys(row).filter(column => column !== 'tenant_id');
  if (columns.some(column => !/^[a-z_]+$/.test(column))) throw new Error('bad payment column');
  const [written] = await conn.query(
    `${onceByReference ? 'INSERT IGNORE INTO payments' : 'INSERT INTO payments'} (${columns.join(', ')}, tenant_id) VALUES (${columns.map(() => '?').join(',')},?)`,
    [...columns.map(column => (row[column] === undefined ? null : row[column])), row.tenant_id]);
  if (onceByReference && written.affectedRows !== 1) return null;
  const number = row.status === 'paid' ? await stampPaymentNumber(conn, { tenantId: row.tenant_id, paymentId: row.id, amount: row.amount }) : null;
  return { id: row.id, number };
}

module.exports = { insertPayment };
