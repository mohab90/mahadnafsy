'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { parsePromoInput } = require('../lib/promoCodeInput');

const ok = body => { const r = parsePromoInput(body); assert.ok(r.value, JSON.stringify(r.error)); return r.value; };
const refused = (body, field) => { const r = parsePromoInput(body); assert.ok(r.error, `${JSON.stringify(body)} should be refused`); assert.equal(r.error.status, 400); assert.match(r.error.message, /[؀-ۿ]/); if (field) assert.equal(r.error.field, field); };

test('a normal code is accepted and tidied: upper case, trimmed, rounded', () => {
  assert.deepEqual(ok({ code: ' black50 ', discount_type: 'percent', discount_value: '50' }),
    { code: 'BLACK50', type: 'percent', discountValue: 50, min: 0, maxUses: null, expiresAt: null });
  assert.equal(ok({ code: 'EID-2026', discount_value: 12.345 }).discountValue, 12.35);
  assert.equal(ok({ code: 'FIX500', discount_type: 'fixed', discount_value: 500, min_order_amount: 2000, max_uses: '20', expires_at: '2026-12-31' }).maxUses, 20);
  assert.equal(ok({ code: 'خصم-العيد', discount_value: 10 }).code, 'خصم-العيد', 'an Arabic code is allowed');
});

test('the discounts the checkout would refuse are refused when the code is made', () => {
  refused({ code: 'ABC', discount_type: 'percent', discount_value: 150 }, 'discount_value');
  refused({ code: 'ABC', discount_type: 'percent', discount_value: 100 }, 'discount_value');
  refused({ code: 'ABC', discount_type: 'percent', discount_value: -5 }, 'discount_value');
  refused({ code: 'ABC', discount_type: 'percent', discount_value: 0 }, 'discount_value');
  refused({ code: 'ABC', discount_type: 'percent', discount_value: 'abc' }, 'discount_value');
  refused({ code: 'ABC', discount_type: 'fixed', discount_value: -1 }, 'discount_value');
  refused({ code: 'ABC', discount_type: 'fixed', discount_value: 99999999 }, 'discount_value');
  refused({ code: 'ABC', discount_type: 'half', discount_value: 10 }, 'discount_type');
});

test('a code that does not fit the column or holds spaces and symbols is refused instead of answering a 500', () => {
  refused({ code: 'A'.repeat(51) + '😀', discount_value: 10 }, 'code');
  refused({ code: 'AB', discount_value: 10 }, 'code');
  refused({ code: 'HAS SPACE', discount_value: 10 }, 'code');
  refused({ code: 'EMOJI😀', discount_value: 10 }, 'code');
  refused({ code: '', discount_value: 10 }, 'code');
  refused({ discount_value: 10 }, 'code');
});

test('the other fields are checked too', () => {
  refused({ code: 'ABC', discount_value: 10, min_order_amount: -1 }, 'min_order_amount');
  refused({ code: 'ABC', discount_value: 10, max_uses: 1.5 }, 'max_uses');
  refused({ code: 'ABC', discount_value: 10, max_uses: -3 }, 'max_uses');
  refused({ code: 'ABC', discount_value: 10, expires_at: 'not a date' }, 'expires_at');
  assert.equal(ok({ code: 'ABC', discount_value: 10, max_uses: 0 }).maxUses, null, '0 means unlimited, as the form always sent it');
});

test('the route asks this before it writes', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'promo-codes.js'), 'utf8');
  assert.ok(source.includes("require('../lib/promoCodeInput')"));
  assert.ok(source.indexOf('parsePromoInput(') < source.indexOf('INSERT INTO promo_codes'), 'validated before the INSERT');
});
