'use strict';
// 25 Nov 2026 (comparison report, F3): the browser's Purchase fired on the redirect's ?success=true, a query string anyone can type and one that arrives
// before the verified callback. It fires once the order's own status says paid.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', '..', 'client', 'pages', 'PaymentSuccess.tsx'), 'utf8');

test('trackPurchase is behind the order being paid', () => {
  const at = source.indexOf('trackPurchase(purchase)');
  assert.ok(at > 0, 'the page still sends Purchase');
  const effect = source.slice(source.lastIndexOf('useEffect(', at), at);
  assert.match(effect, /tracked\.state !== 'paid'/, 'it returns unless the order is paid');
  assert.match(source.slice(at, at + 160), /tracked\.state\]/, 'and re-runs when the status changes');
});
