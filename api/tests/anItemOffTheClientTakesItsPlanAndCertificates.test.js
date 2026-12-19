'use strict';

// 18 Dec 2026 live test (C160884): after its three payments were deleted the course was gone from the client, but its instalment plan stayed with four
// scheduled instalments (a debt the client no longer owed) and its certificate request stayed «بانتظار الدفع» with no delete on the client's file.
// lib/itemOffClient.js now runs when an item comes off a client (desk removal or the last payment deleted): plans close, an unpaid request goes,
// a request with money on it is marked for the desk. The client's certificates tab has the managers' delete.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const planFollowsMoney = require('../lib/planFollowsMoney');
const { itemOffClient, certificatesText, unpaidRequest } = require('../lib/itemOffClient');

const ROOT = path.join(__dirname, '..', '..');

function fakeDb(requests) {
  const calls = [];
  return {
    calls,
    async query(sql, params) {
      calls.push({ sql, params });
      if (/FROM certificate_requests cr/.test(sql)) return [requests];
      return [{ affectedRows: 1 }];
    },
  };
}

test('an unpaid request is removed, one with money on it is marked, a delivered one is left alone; the plans close', async t => {
  const original = planFollowsMoney.closeItemPlans;
  t.after(() => { planFollowsMoney.closeItemPlans = original; });
  let closedFor = null;
  planFollowsMoney.closeItemPlans = async (_db, args) => { closedFor = args; return [{ amount: 1000, due: '2027-01-18', currency: 'EGP' }]; };
  const db = fakeDb([
    { id: 'r1', type: 'BRITISH', status: 'PENDING', paid_amount: 0, prior_paid: 0, live_payments: 0 },
    { id: 'r2', type: 'AMERICAN', status: 'PRICED', paid_amount: 100, prior_paid: 0, live_payments: 1 },
    { id: 'r3', type: 'OLD', status: 'DELIVERED', paid_amount: 500, prior_paid: 0, live_payments: 1 },
  ]);
  const off = await itemOffClient(db, { tenantId: 't', subscriberId: 's1', courseId: 'c1', today: '2026-12-18', title: 'مدخل' });
  assert.deepEqual(closedFor, { tenantId: 't', subscriberId: 's1', courseId: 'c1', bundleId: null, today: '2026-12-18' });
  assert.equal(off.closed.length, 1);
  assert.deepEqual(off.removedCertificates, ['BRITISH']);
  assert.deepEqual(off.flaggedCertificates, ['AMERICAN']);
  assert.ok(db.calls.some(c => /DELETE FROM certificate_requests/.test(c.sql) && c.params[0] === 'r1'));
  assert.ok(db.calls.some(c => /UPDATE certificate_requests SET admin_note/.test(c.sql) && c.params[1] === 'r2'));
  assert.ok(!db.calls.some(c => c.params && c.params.includes('r3') && /UPDATE|DELETE/.test(c.sql)));
  assert.match(certificatesText(off), /اتشال طلب شهادة/);
  assert.match(certificatesText(off), /محتاج مراجعة/);
});

test('a request with money before the system, or a payment tied to it, is not "unpaid"', () => {
  assert.equal(unpaidRequest({ status: 'PENDING', paid_amount: 0, prior_paid: 0, live_payments: 0 }), true);
  assert.equal(unpaidRequest({ status: 'PENDING', paid_amount: 0, prior_paid: 50, live_payments: 0 }), false);
  assert.equal(unpaidRequest({ status: 'PRICED', paid_amount: 0, prior_paid: 0, live_payments: 1 }), false);
  assert.equal(unpaidRequest({ status: 'PAID', paid_amount: 0, prior_paid: 0, live_payments: 0 }), false);
});

test('a client with no item says nothing and touches nothing', async () => {
  const db = fakeDb([]);
  const off = await itemOffClient(db, { tenantId: 't', subscriberId: 's1' });
  assert.deepEqual(off, { closed: [], removedCertificates: [], flaggedCertificates: [] });
  assert.equal(db.calls.length, 0);
});

test('deleting the last payment of an item and removing the course both run itemOffClient; the certificates tab has the managers\' delete', () => {
  const corrections = fs.readFileSync(path.join(ROOT, 'api/lib/paymentCorrections.js'), 'utf8');
  assert.match(corrections, /await itemOffClient\(conn,/);
  const actions = fs.readFileSync(path.join(ROOT, 'api/lib/clientCourseActions.js'), 'utf8');
  assert.match(actions, /await itemOffClient\(db,/);
  const panel = fs.readFileSync(path.join(ROOT, 'admin/pages/unified-client/UnifiedClientCertificatesPanel.tsx'), 'utf8');
  assert.match(panel, /deleteCertificateRequest\(request\.id\)/);
  assert.match(panel, /confirmDialog\(/);
  const page = fs.readFileSync(path.join(ROOT, 'admin/pages/UnifiedClientPage.tsx'), 'utf8');
  assert.match(page, /canDeleteRequests=\{canManageCertificates\(isAdmin, currentStaff\?\.role\)\}/);
});
