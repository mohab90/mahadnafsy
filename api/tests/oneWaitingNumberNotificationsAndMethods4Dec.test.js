'use strict';

/**
 * 4 Dec 2026, the owner's second list: one «مستنية مراجعة» number on every board, a decided payment's waiting notifications leave the bell, «دفعة جديدة»
 * folded an hour at a time, and the orders filter offering each box once whatever its spellings.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('a waiting payment is one definition, and the boards count from it', () => {
  const { WAITING_PAYMENT_SQL } = require('../lib/waitingReview');
  assert.equal(WAITING_PAYMENT_SQL('p'), "p.status = 'pending' AND p.amount > 0 AND p.deleted_at IS NULL");
  assert.match(read('api/lib/managementHub.js'), /waitingReview\(pool, \{ tenantId \}\)/);
  assert.match(read('api/lib/managementHub.js'), /AND \$\{WAITING_PAYMENT_SQL\('p'\)\}\$\{pay\.sql\}/);
  assert.match(read('api/lib/teamReports.js'), /WHERE p\.tenant_id=\? AND \$\{WAITING_PAYMENT_SQL\('p'\)\}/);
  assert.match(read('api/routes/finance/cockpit.js'), /FROM payments p WHERE p\.tenant_id=\? AND \$\{WAITING_PAYMENT_SQL\('p'\)\}/);
  // The orders page's tile adds the new clients' requests, which its review tab lists too.
  assert.match(read('admin/pages/dashboard/tabs/orders/OrdersAdminView.tsx'), /value: desk\.counts\.review \+ clientRequests\.count/);
});

test('waitingReview counts the three things the review tab lists, and says which', async () => {
  const { waitingReview, waitingReviewText } = require('../lib/waitingReview');
  const answers = [4, 1, 1];
  const asked = [];
  const db = { query: async (sql, params) => { asked.push({ sql, params }); return [[{ n: answers[asked.length - 1] }]]; } };
  const counts = await waitingReview(db, { tenantId: 'T' });
  assert.deepEqual(counts, { payments: 4, orders: 1, requests: 1, total: 6 });
  assert.ok(asked.every(call => call.params[0] === 'T'));
  assert.equal(waitingReviewText(counts), '6 مستنية مراجعة (4 دفعة · 1 طلب من الموقع · 1 عميل جديد)');
  assert.equal(waitingReviewText({ payments: 5, orders: 0, requests: 0, total: 5 }), '5 مستنية مراجعة');
});

test('a decided payment clears its waiting notifications, in the status route and in a void', async () => {
  const { settleWaitingNotifications, WAITING_TITLES } = require('../lib/notification');
  const asked = [];
  const db = { query: async (sql, params) => { asked.push({ sql, params }); return [{ affectedRows: 2 }]; } };
  assert.equal(await settleWaitingNotifications(db, { tenantId: 'T', paymentId: null }), 0);
  assert.equal(asked.length, 0);
  assert.equal(await settleWaitingNotifications(db, { tenantId: 'T', paymentId: 'p1' }), 2);
  assert.deepEqual(asked[0].params, ['T', ...WAITING_TITLES, 'p1']);
  assert.match(asked[0].sql, /JSON_UNQUOTE\(JSON_EXTRACT\(data_json, '\$\.paymentId'\)\) = \?/);
  assert.match(read('api/routes/core/financepay.js'), /if \(status !== 'pending'\) settleWaitingNotifications\(pool, \{ tenantId, paymentId: id \}\)/);
  assert.match(read('api/lib/paymentCorrections.js'), /await settleWaitingNotifications\(conn, \{ tenantId, paymentId \}\)\.catch\(\(\) => 0\);/);
  // The titles the senders use are the ones cleared.
  assert.ok(read('api/routes/subscriber-payments.js').includes(`'${WAITING_TITLES[0]}'`));
  assert.ok(read('api/routes/misc/_shared.js').includes(`'${WAITING_TITLES[1]}'`));
});

test('«دفعة جديدة» folds an hour at a time, and the orders filter offers each box once', () => {
  assert.match(read('api/routes/subscriber-payments.js'), /\{ coalesceMinutes: 60, summarize: count => `\$\{count\} دفعة جديدة اتسجلت في الساعة دي/);
  const page = read('api/routes/orders-page.js');
  assert.match(page, /methodChannels: Object\.fromEntries\(methodNames\.map\(raw => \[raw, String\(raw\)\.toUpperCase\(\) === 'MANUAL' \? 'غير محدد' : canonicalChannel\(raw\)\]\)\)/);
  const { canonicalChannel } = require('../lib/paymentChannels');
  assert.equal(canonicalChannel('فودفوان كاس 1010'), canonicalChannel('فودافون كاش 1010'));
  assert.equal(canonicalChannel('تحويل لأحمد السعودية'), canonicalChannel('أحمد السعودية'));
  assert.equal(canonicalChannel('اورانج ماني 7720'), canonicalChannel('اورانج كاش 7720'));
  const desk = read('admin/pages/dashboard/tabs/orders/useOrdersDesk.ts');
  assert.match(desk, /\(methodsInUse \|\| \[\]\)\.filter\(raw => channelOf\(raw\) === filters\.method\)/);
  assert.match(desk, /methodOptions: \[\.\.\.new Set\(\(methodsInUse \|\| \[\]\)\.map\(channelOf\)\.filter\(Boolean\)\)\]/);
});
