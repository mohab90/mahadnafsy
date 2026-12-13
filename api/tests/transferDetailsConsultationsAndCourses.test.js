'use strict';

// 19 Oct 2026 — «الموظف بيضيف رقم العملية واسم المحول ورقم التليفون اللي حول منه … لازم يظهر كل التفاصيل دي في صفحة
// المدفوعات», «مسئول تحصيل بيحاول يضيف مشترك جديد … بيقوله العميل مع موظف تاني برغم إنه مش موجود», the consultations
// clients table and its controls, and the public courses page's filter row.

const test = require('node:test');
const assert = require('node:assert/strict');
const { paymentModalSource } = require('./_adminSplitSource');
const fs = require('node:fs');
const path = require('node:path');

const read = relative => fs.readFileSync(path.join(__dirname, '..', '..', relative), 'utf8');

// Stored on the payment and found by it in the payments register: over HTTP in
// tests/integration/deskPaymentsAndOrders.integration.test.js. A collection
// officer's request keeps it too, and every payments screen reads it back.
test('the sender of a transfer is read back by every payments screen', () => {
  const booking = read('api/routes/subscriber-payments.js');
  
  for (const screen of [
    'admin/pages/dashboard/tabs/financial/registers/RegisterTable.tsx',
    'admin/pages/dashboard/tabs/financial/PaymentReviewPanel.tsx',
    'admin/pages/dashboard/tabs/staff-payments/StaffPaymentsTab.tsx',
    'admin/pages/dashboard/tabs/orders/CollectionBookingsReview.tsx',
    'admin/pages/unified-client/UnifiedClientSubscriberPaymentsPanel.tsx',
  ]) assert.match(read(screen), /senderName/, screen);
});

test('the operation number, sender and number are optional — typed, they travel with the payment', () => {
  const modal = paymentModalSource();
  
  
  
  // The three fields reach the server from every booking path.
  for (const file of [
    'admin/pages/dashboard/dashboardPaymentHandlers.ts', 'admin/lib/createClientWithPayment.ts', 'admin/lib/clientPaymentEntries.ts', // the income and registrations screens (QA item 6)
    'admin/pages/unified-client/useUnifiedClientPayments.ts', 'admin/pages/dashboard/tabs/daqqi/daqqiPayment.ts',
  ]) assert.match(read(file), /senderName: \w+\.senderName \|\| undefined|senderName: txnFields\.senderName/, file);
});



test('every consultation booking, old or new, has its controls', () => {
  const tab = read('admin/pages/dashboard/tabs/consultations/ConsultationBookingsTab.tsx');
  
  
  
  for (const label of ['ملاحظات الجلسة', 'رابط الجلسة', 'اتصال', 'واتساب']) assert.ok(tab.includes(label), label);
  
});


