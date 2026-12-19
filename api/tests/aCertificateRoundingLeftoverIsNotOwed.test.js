'use strict';

// 18 Dec 2026 live test: an online Saudi client's certificate stood at 579 of 580 SAR, and «الشهادة بتتحرك بعد ما رسومها تتدفع كاملة» kept it from moving for good.
// A currency rounding leftover of one unit or less now counts as the fee paid (lib/certificatePayments.js certificateFeeCovered), on the request's own status, on
// the desk's list and in the check that lets a certificate move past payment; tools/certificate-rounding-leftovers.cjs re-reads the ones already stuck.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { certificateFeeCovered, certificateFeeLeft, syncCertificateRequest, CERT_ROUNDING_TOLERANCE } = require('../lib/certificatePayments');

const ROOT = path.join(__dirname, '..', '..');

test('one unit short is paid; more than that is still owed; nothing priced is never paid', () => {
  assert.equal(CERT_ROUNDING_TOLERANCE, 1);
  assert.equal(certificateFeeCovered(579, 580), true);
  assert.equal(certificateFeeCovered(579.5, 580), true);
  assert.equal(certificateFeeCovered(578.99, 580), false);
  assert.equal(certificateFeeCovered(580, 580), true);
  assert.equal(certificateFeeCovered(100, 0), false);
  assert.equal(certificateFeeLeft(579, 580), 0);
  assert.equal(certificateFeeLeft(400, 500), 100);
  assert.equal(certificateFeeLeft(1, 0), null);
});

function fakeDb({ paid, price, status = 'PRICED' }) {
  const writes = [];
  return {
    writes,
    async query(sql, params) {
      if (/FROM certificate_requests cr WHERE cr\.id=\?/.test(sql)) return [[{ id: 'r1', type: 'AMERICAN', status, price, paid_amount: 0, prior_paid: 0, currency: 'SAR', nationality: 'saudi_resident', prior: 0 }]];
      if (/SELECT COUNT\(\*\) AS n FROM payments/.test(sql)) return [[{ n: 1 }]];
      if (/SUM\(amount\)/.test(sql)) return [[{ paid }]];
      if (/UPDATE certificate_requests/.test(sql)) { writes.push(params); return [{ affectedRows: 1 }]; }
      return [[]];
    },
  };
}

test('the request moves to PAID at 579 of 580, and stays waiting at 570', async () => {
  const stuck = fakeDb({ paid: 579, price: 580 });
  assert.equal((await syncCertificateRequest(stuck, 't', 'r1')).status, 'PAID');
  const owed = fakeDb({ paid: 570, price: 580 });
  assert.equal((await syncCertificateRequest(owed, 't', 'r1')).status, 'PRICED');
});

test('the desk\'s list, the move past payment and the client\'s tab read the same rule; the repair tool is a dry run by default', () => {
  const route = fs.readFileSync(path.join(ROOT, 'api/routes/certificates.js'), 'utf8');
  assert.match(route, /complete: certificateFeeCovered\(paid, due\)/);
  assert.match(route, /return certificateFeeCovered\(Number\(request\.paid_amount\) \|\| 0, priceDue\(request, systemPrice, own\)\)/);
  const panel = fs.readFileSync(path.join(ROOT, 'admin/pages/unified-client/UnifiedClientCertificatesPanel.tsx'), 'utf8');
  assert.match(panel, /short <= 1 \? 0 : short/);
  const tool = fs.readFileSync(path.join(ROOT, 'api/tools/certificate-rounding-leftovers.cjs'), 'utf8');
  assert.match(tool, /process\.argv\.includes\('--apply'\)/);
  assert.match(tool, /writeFileSync\(file/);
});
