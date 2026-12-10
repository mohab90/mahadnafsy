'use strict';

/**
 * 4 Dec 2026, the owner: the discount's reason shown to the accountant, the payments table laid out so its columns do not run into each other, and the client's name on
 * a certificate one value that every screen reads and writes.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('the orders page hands the accountant the discount and the reason the booking wrote', () => {
  const route = read('api/routes/orders-page.js');
  assert.match(route, /SELECT id, discount FROM payments WHERE tenant_id = \? AND id IN/);
  assert.match(route, /discount: crm \? \(discountOf\.get\(String\(row\.id\)\) \?\? null\) : null,/);
  assert.match(route, /discount_reason: crm \? reasonOf\(row\.note\) : null,/);
  // The booking keeps the figure on the payment and the reason in its note; a new client below the official price cannot be booked without one.
  const booking = read('api/routes/subscriber-payments.js');
  assert.match(booking, /code: 'DISCOUNT_REASON_REQUIRED'/);
  assert.match(booking, /`سبب الخصم: \$\{reason\}`/);
  const view = read('admin/pages/dashboard/tabs/orders/OrdersAdminView.tsx');
  assert.match(view, /<span className="font-bold">خصم \{row\.discount\.toLocaleString\('ar-EG-u-nu-latn'\)\}<\/span>/);
  assert.match(view, /السبب: \{row\.discountReason \|\| /);
});

test('the payments table is ten fixed columns, and the rows of new clients fill the same ten', () => {
  const view = read('admin/pages/dashboard/tabs/orders/OrdersAdminView.tsx');
  const table = view.slice(view.indexOf('data-cards="orders"'), view.indexOf('</thead>', view.indexOf('data-cards="orders"')));
  assert.match(view, /<table className="w-full table-fixed text-xs min-w-\[1100px\] border-collapse" data-no-stack data-cards="orders">/);
  const shares = [...table.matchAll(/<col className="w-\[(\d+)%\]" \/>/g)].map(match => Number(match[1]));
  assert.equal(shares.length, 10);
  assert.equal(shares.reduce((sum, share) => sum + share, 0), 100);
  assert.equal((table.match(/<th /g) || []).length, 10);
  const body = view.slice(view.indexOf('<tr data-card-row'), view.indexOf('</tr>', view.indexOf('<tr data-card-row')));
  assert.equal((body.match(/<td /g) || []).length, 10, 'a cell for every heading');
  assert.match(view, /<td colSpan=\{10\} className="py-12/);
  const requests = read('admin/pages/dashboard/tabs/orders/ClientRequestRows.tsx');
  const row = requests.slice(requests.indexOf('<tr key={`request-'), requests.indexOf('</tr>', requests.indexOf('<tr key={`request-')));
  assert.equal((row.match(/<td /g) || []).length, 10);
});

test('the Arabic name on a certificate is the client\'s: the desk and the client\'s page write it in one place, and new certificates read it', () => {
  const data = read('api/lib/certificateData.js');
  assert.match(data, /UPDATE subscribers SET name_ar = \? WHERE id = \? AND tenant_id = \?/);
  // Only certificates not printed yet follow.
  assert.match(data, /UPDATE certificate_requests SET name_ar = \? WHERE tenant_id = \? AND subscriber_id = \? AND status IN \('PENDING', 'PRICED', 'PAID', 'IN_PROGRESS', 'NOT_SENT'\)/);
  const desk = read('api/routes/certificates.js');
  assert.match(desk, /if \(arabic\.value\) await setClientCertificateName\(conn, \{ tenantId: req\.tenantId, subscriberId: request\.subscriber_id, nameAr: arabic\.value \}\);/);
  assert.match(desk, /const nameForRequest = b\.nameAr \|\| named\?\.name_ar \|\| certificateNameOf\(named\?\.name\);/);
  assert.match(desk, /b\.nameAr \|\| sub\.name_ar \|\| certificateNameOf\(sub\.name\)/);
  assert.match(read('api/lib/certificatePayments.js'), /client\?\.name_ar \|\| certificateNameOf\(client\?\.name\),/);
  const page = read('api/routes/misc/clientCertificateData.js');
  assert.match(page, /if \(arabic\.value\) await setClientCertificateName\(conn, \{ tenantId: req\.tenantId, subscriberId: row\.id, nameAr: arabic\.value \}\);/);
  assert.match(page, /nameAr: await shownCertificateName\(pool, req\.tenantId, row\)/);
  assert.match(page, /typedArabic !== String\(await shownCertificateName\(conn, req\.tenantId, row\)\)\.trim\(\)/);
  assert.match(read('admin/pages/unified-client/ClientCertificateDataModal.tsx'), /\.\.\.\(nameAr\.trim\(\) && nameAr\.trim\(\) !== \(loaded\?\.nameAr \|\| ''\)\.trim\(\) \? \{ nameAr: nameAr\.trim\(\) \} : \{\}\)/);
});

test('setClientCertificateName writes the client and their certificates, and nothing without a client or a name', async () => {
  const { setClientCertificateName } = require('../lib/certificateData');
  const asked = [];
  const db = { query: async (sql, params) => { asked.push({ sql, params }); return [{ affectedRows: 1 }]; } };
  assert.equal(await setClientCertificateName(db, { tenantId: 'T', subscriberId: null, nameAr: 'أ ب ج' }), false);
  assert.equal(await setClientCertificateName(db, { tenantId: 'T', subscriberId: 's1', nameAr: '' }), false);
  assert.equal(asked.length, 0);
  assert.equal(await setClientCertificateName(db, { tenantId: 'T', subscriberId: 's1', nameAr: 'محمد أحمد علي' }), true);
  assert.deepEqual(asked.map(call => call.params), [['محمد أحمد علي', 's1', 'T'], ['محمد أحمد علي', 'T', 's1']]);
});
