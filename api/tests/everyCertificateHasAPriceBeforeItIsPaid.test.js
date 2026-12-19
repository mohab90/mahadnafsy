'use strict';

// 18 Dec 2026 live test: the embassy attestations («توثيق السفارة السعودية / الإماراتية») had no price on the list, so they could be sold at any figure, and one
// client showed 600 SAR with no source. Rule (13 Dec 2026, the owner): every certificate has a price, an unpriced payment is refused.
//   - a figure typed in the payment dialog for a certificate with no price is taken only from an account that may set a client's price, and written as this
//     client's price (decideCertificatePrice → own); anyone else gets an Arabic refusal;
//   - a type the price list prices nowhere cannot be asked for (desk and site), «أخرى» aside; the site's pay page refuses a certificate with no price.
// And one open request per certificate, course and client (the same external certificate twice, 480 and 479): the desk's payment refuses to open a second one.

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { decideCertificatePrice, typeIsPriced, applyCertificatePayment } = require('../lib/certificatePayments');

const ROOT = path.join(__dirname, '..', '..');

function fakeDb({ pricing = {}, request = null, open = null } = {}) {
  return {
    async query(sql) {
      if (/FROM tenant_settings/.test(sql)) return [[{ config_json: JSON.stringify({ extra_cert_pricing: JSON.stringify(pricing) }) }]];
      if (/FROM client_item_money/.test(sql)) return [[]];
      if (/FROM certificate_requests\s+WHERE id=\? AND tenant_id=\? LIMIT 1 FOR UPDATE/.test(sql)) return [[request]];
      if (/FROM certificate_requests WHERE id=\? AND tenant_id=\? LIMIT 1/.test(sql)) return [[request]];
      if (/status IN \('PENDING','PRICED'\) LIMIT 1/.test(sql)) return [[open]];
      if (/FROM subscribers/.test(sql)) return [[{ name: 'x', nationality: null, branch: 'ONLINE' }]];
      if (/bundle_courses|FROM enrollments/.test(sql)) return [[]];
      return [[]];
    },
  };
}

const EMBASSY = { type: 'SAUDI_EMBASSY', currency: 'SAR' };

test('an embassy attestation with no price: refused for a typed figure from an account without the price right', async () => {
  await assert.rejects(decideCertificatePrice(fakeDb(), 't', { ...EMBASSY, stated: 600, canSetPrice: false }), error => error.code === 'CERTIFICATE_PRICE_MISSING' && /سعر/.test(error.message));
  await assert.rejects(decideCertificatePrice(fakeDb(), 't', { ...EMBASSY, stated: null, canSetPrice: true }), error => error.code === 'CERTIFICATE_PRICE_MISSING');
});

test('a manager\'s typed figure becomes this client\'s own price (with its history), not a figure from nowhere', async () => {
  const decided = await decideCertificatePrice(fakeDb(), 't', { ...EMBASSY, stated: 600, canSetPrice: true });
  assert.deepEqual(decided, { price: 600, own: true, existing: false });
});

test('a priced type is untouched', async () => {
  const pricing = { AMERICAN_BOARD: { residentSAR: 580 } };
  const decided = await decideCertificatePrice(fakeDb({ pricing }), 't', { type: 'AMERICAN_BOARD', currency: 'SAR', stated: null });
  assert.deepEqual(decided, { price: 580, own: false, existing: false });
  assert.equal(typeIsPriced(pricing, 'AMERICAN_BOARD'), true);
  assert.equal(typeIsPriced(pricing, 'SAUDI_EMBASSY'), false);
  assert.equal(typeIsPriced({ X: { egyptianEGP: 0, residentSAR: 0 } }, 'X'), false);
});

test('the desk\'s payment does not open a second request for a certificate the client is waiting on', async () => {
  const pricing = { AMERICAN_BOARD: { residentSAR: 580 } };
  const db = fakeDb({ pricing, open: { id: 'r-480', certificate_code: 'MAHAD123456', currency: 'SAR' } });
  await assert.rejects(applyCertificatePayment({
    certificate_request_id: 'new-id', subscriber_id: 's1', course_id: 'c1', amount: 100, currency: 'SAR', cert_type: 'AMERICAN_BOARD',
    name_en: 'TEST CLIENT', course_start_date: '2026-01-01', course_end_date: '2026-03-01',
  }, db, 't', { requireDetails: true }), error => error.code === 'CERTIFICATE_REQUEST_OPEN' && /MAHAD123456/.test(error.message));
});

test('the desk and the site refuse to open a request for a type with no price; the site pay page refuses one with no price', () => {
  const route = fs.readFileSync(path.join(ROOT, 'api/routes/certificates.js'), 'utf8');
  assert.equal((route.match(/!typeIsPriced\(pricingConfig, type\)/g) || []).length, 2);
  assert.ok(route.includes("OPEN_UNPRICED_TYPES = new Set(['OTHER', 'INSTITUTE'])"));
  assert.match(route, /CERTIFICATE_TYPE_UNPRICED/);
  const site = fs.readFileSync(path.join(ROOT, 'api/routes/lead-capture-crm.js'), 'utf8');
  assert.match(site, /if \(ask === null\) return res\.status\(409\)/);
});
