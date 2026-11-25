'use strict';
// 25 Nov 2026 (comparison report, S18): both installment panels said creating plans and recording their payments was «موقوف مؤقتًا» while the API has them on
// unless INSTALLMENT_WRITES_ENABLED=false. The banner says what the panel is — a view — and where the plan is made.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = relative => fs.readFileSync(path.join(__dirname, '..', '..', relative), 'utf8');

test('the API has installment writes on unless switched off', () => {
  const source = read('api/routes/installments.js');
  assert.ok(source.includes("process.env.INSTALLMENT_WRITES_ENABLED !== 'false'"));
});

test('neither panel claims the writes are suspended', () => {
  for (const file of ['admin/pages/dashboard/tabs/financial/FinancialInstallmentsPanel.tsx', 'admin/pages/unified-client/UnifiedClientInstallmentsPanel.tsx']) {
    const source = read(file);
    assert.ok(!source.includes('موقوفان'), `${file} does not say the writes are stopped`);
    assert.ok(source.includes('من نافذة الدفع بتاعة العميل'), `${file} says where the plan is made`);
  }
});
