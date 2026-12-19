'use strict';
/** 23 Nov 2026: every receipt carries its institute-wide number — «إيراد» for money in, «صرف» for money paid out — on the print, in the lists, and every insert path takes one. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');

test('the printed receipt and the register carry the income number, the expenses list the disbursement number', () => {
  const print = read('admin/components/payment-modal/PrintReceiptModal.tsx');
  assert.match(print, /إيصال إيراد رقم \$\{data\.incomeNo\}/);
  assert.match(read('admin/components/payment-modal/usePaymentModalModel.tsx'), /takeIncomeLabel\(\)/);
  assert.match(read('admin/pages/dashboard/tabs/financial/registers/RegisterTable.tsx'), /institutionReceiptLabel\(row\)/);
  assert.match(read('admin/pages/dashboard/tabs/financial/ExpenseTable.tsx'), /صرف \$\{expense\.disbursementNo\}/);
});

test('every path that inserts a payment numbers it in the same transaction, and every payout path takes a disbursement number', () => {
  for (const file of ['api/lib/orderPaymentConfirmation.js', 'api/lib/paymobFinalise.js', 'api/lib/refunds.js', 'api/routes/auth/staffAccounts.js', 'api/routes/core/payops.js', 'api/routes/installments.js', 'api/routes/payment-proofs.js', 'api/routes/subscriber-payments.js']) {
    assert.match(read(file), /insertPayment\(conn, \{/, file);
  }
  // The one place that adds a payment gives it its number (tests/oneWriterPerTable.test.js holds every door to it).
  assert.match(read('api/lib/paymentRows.js'), /stampPaymentNumber\(conn/);
  assert.match(read('api/routes/admin-operations.js'), /nextDisbursementNo\(conn/);
  assert.match(read('api/lib/salaryPayout.js'), /nextDisbursementNo\(db/);
  assert.match(read('api/lib/salaryAdvances.js'), /disbursement_no=\?/);
  assert.match(read('api/routes/hr/records.js'), /nextDisbursementNo\(conn/);
});
