'use strict';

// 1 Dec 2026, the owner: «الدقي مينفعش يكون عنده عملة غير الجنيه». A payment, a price, a booking or a plan of the Dokki branch in another currency is refused as it is entered.
// What is already recorded is not touched (tools/dokki-foreign-currency-count.cjs lists it), and money a card already paid is never refused.
const { normalizeBranch } = require('./branches');

const isPoundsOnly = branch => normalizeBranch(branch, null) === 'DAQQI';

function assertBranchCurrency(branch, currency) {
  if (!isPoundsOnly(branch) || String(currency || 'EGP').toUpperCase() === 'EGP') return;
  throw Object.assign(new Error('فرع الدقي بالجنيه المصري بس — غيّر العملة لجنيه وسجّل تاني.'), { status: 400, statusCode: 400, code: 'DOKKI_POUNDS_ONLY' });
}

const { phoneVariants } = require('./subscriberIdentity');
const { toIdentity } = require('./phoneNumber');

/** The branch of the client a site request is for: by the client, else the account, the e-mail, the number. Null when nobody is known by any of them. */
async function branchOfClient(db, { tenantId, subscriberId = null, uid = null, email = '', phone = '' }) {
  const tries = [
    [subscriberId, 'id=?', [subscriberId]],
    [uid, 'firebase_uid=?', [uid]],
    [String(email || '').trim(), 'email=?', [String(email || '').toLowerCase().trim()]],
  ];
  const spellings = phoneVariants(toIdentity(phone));
  tries.push([spellings.length, `phone IN (${spellings.map(() => '?').join(',')})`, spellings]);
  for (const [known, clause, params] of tries) {
    if (!known) continue;
    const [[row]] = await db.query(`SELECT branch FROM subscribers WHERE tenant_id=? AND ${clause} ORDER BY deleted_at IS NULL DESC, created_at DESC LIMIT 1`, [tenantId, ...params]);
    if (row) return row.branch;
  }
  return null;
}

/** The visitor's context as this client is sold in: a Dokki client pays pounds wherever they are. */
async function contextForClient(db, clientContext, client) {
  if (!clientContext.locationResolved || clientContext.currency === 'EGP') return clientContext;
  return isPoundsOnly(await branchOfClient(db, client)) ? { ...clientContext, currency: 'EGP', branch: 'DAQQI' } : clientContext;
}

/** An order about to be paid (card, receipt): refused when it is a Dokki client's in another currency. Money already captured never comes here. */
async function assertOrderCurrency(db, { tenantId, order }) {
  if (String(order.currency || 'EGP').toUpperCase() === 'EGP') return;
  assertBranchCurrency(await branchOfClient(db, { tenantId, subscriberId: order.subscriber_id, email: order.customer_email, phone: order.customer_phone }), order.currency);
}

module.exports = { assertBranchCurrency, assertOrderCurrency, branchOfClient, contextForClient, isPoundsOnly };
