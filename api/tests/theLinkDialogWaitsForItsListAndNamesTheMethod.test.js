'use strict';
/**
 * 21 Nov 2026 (lab, accountant on «التحويلات ← ربط»): the dialog read «لا توجد دفعات قيد المراجعة حالياً» for the seconds the server took to answer (11,856 payments
 * wait on the lab), and every payment in it carried its method as stored («TRANSFER», «CASH»). It says it is loading, and names the method in Arabic.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = rel => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8');

test('the link dialog says it is loading until the candidates arrive, then says there are none', () => {
  const view = read('admin/pages/dashboard/tabs/orders/OrdersAdminView.tsx');
  assert.match(view, /const \[linkLoading, setLinkLoading\] = useState\(false\)/);
  assert.match(view, /setLinkLoading\(true\)/);
  assert.match(view, /\.finally\(\(\) => \{ if \(alive\) setLinkLoading\(false\); \}\)/);
  assert.match(view, /pendingOrders\.length === 0 && linkLoading \? \(\s*<div[^>]*>جاري تحميل الدفعات…<\/div>\s*\) : pendingOrders\.length === 0 \? \(/);
});

test('each candidate names its method through paymentMethodLabel, and an own payment without a title names its type in Arabic', () => {
  const view = read('admin/pages/dashboard/tabs/orders/OrdersAdminView.tsx');
  assert.match(view, /\{order\.itemTitle\} · \{paymentMethodLabel\(order\.paymentMethod\)\}/);
  assert.doesNotMatch(view, /\{order\.itemTitle\} · \{order\.paymentMethod\}/);
  const desk = read('admin/pages/dashboard/tabs/orders/useOrdersDesk.ts');
  assert.match(desk, /paymentTypeLabels\[p\.paymentType\?\.toLowerCase\(\) as PaymentItemType\]/);
});
