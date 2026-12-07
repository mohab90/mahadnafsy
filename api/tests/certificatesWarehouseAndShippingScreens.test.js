'use strict';
/** 23 Nov 2026: beside every additional certificate «في المخزن» and «في الشحن» (a dialog with the address and the governorate, both required), a «شركة الشحن» tab with its filters, export and
 * «تم التسليم», and «فلتر المخزن». No «من غير سداد» tab is left on any certificates screen. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');
const TABS = 'admin/pages/dashboard/tabs';

test('every certificate row carries the five buttons that move it — «في الشحن» among them — and the dialog holds the required address and the 27 governorates', () => {
  const parts = read(TABS + '/cert-requests/CertDeskParts.tsx');
  assert.match(parts, /data-testid=\{`cert-move-\$\{button\.status\}`\}/);
  for (const file of ['CertRequestCard.tsx', 'SheetCertCard.tsx']) assert.match(read(TABS + '/cert-requests/' + file), /<MoveButtons status=\{row\.status\} busy=\{busy\} onMove=\{onMove\} \/>/, file);
  const desk = read(TABS + '/cert-requests/ExternalCertificatesDesk.tsx');
  assert.match(desk, /if \(status === 'shipped' && !hasAddress\(row\)\) setShipping\(\{ kind: 'request', row \}\)/, '«في الشحن» asks for the address when the certificate has none');
  assert.match(desk, /status === 'shipped' && !data && !hasAddress\(row\)/, 'and so does a warehouse certificate');
  const dialog = read(TABS + '/cert-requests/ShippingDialog.tsx');
  assert.match(dialog, /عنوان العميل بالتفصيل \*/);
  assert.match(dialog, /المحافظة \*/);
  assert.match(dialog, /EGYPT_GOVERNORATES\.map/);
  assert.match(dialog, /useState\(row\.shippedAt \|\| cairoDateOnly\(\)\)/, 'the day is today, editable');
  assert.match(dialog, /disabled=\{saving \|\| !ready\}/);
});

test('29 Nov 2026: «الشهادات الخارجية» holds the seven tabs and the company sheet, «فلتر المخزن» is gone, and no tab is called «من غير سداد»', () => {
  const tab = read(TABS + '/CertRequestsTab.tsx');
  assert.match(tab, /\['external', 'الشهادات الخارجية', undefined\], \['institute', 'شهادات المعهد', undefined\]/);
  const desk = read(TABS + '/cert-requests/ExternalCertificatesDesk.tsx');
  assert.match(desk, /tab === 'shipping' && companySheet && <div[^>]*><ShippingSheetPanel notify=\{notify\} \/>/, 'the company sheet is in «الشحن»');
  for (const file of ['CertRequestsTab.tsx', 'cert-requests/ExternalCertificatesDesk.tsx']) {
    const source = read(TABS + '/' + file);
    assert.equal(source.includes('warehouse-filter') || source.includes('فلتر المخزن'), false, file);
  }
  for (const file of ['CertRequestsTab.tsx', 'cert-requests/ExternalCertificatesDesk.tsx', 'InstituteCertificatesPanel.tsx', 'DokkiCertificateRequestsPanel.tsx', 'ExtraRequestsPanel.tsx', 'cert-requests/CertRequestFilters.tsx']) {
    assert.equal(read(TABS + '/' + file).includes('من غير سداد'), false, file);
  }
});

test('the shipping sheet shows the columns, filters by state, governorate and day, exports Excel and CSV, and marks a delivery', () => {
  const sheet = read(`${TABS}/cert-requests/ShippingSheetPanel.tsx`);
  for (const text of ['اسم العميل', 'التليفون', 'الاسم بالإنجليزي على الشهادة', 'محتوى الشحنة', 'العنوان', 'المحافظة', 'تاريخ الإرسال للشحن', 'الحالة']) assert.ok(sheet.includes(text), text);
  assert.match(sheet, /aria-label="المحافظة"/);
  assert.match(sheet, /type="date"/);
  assert.match(sheet, /exportToExcel\(/);
  assert.match(sheet, /exportCSV\(/);
  assert.match(sheet, /data-testid="mark-delivered"/);
  assert.match(sheet, /all: '1'/, 'the export is the whole match, not the page');
  // 7 Dec 2026: one line per client's parcel, received or returned whole.
  assert.ok(sheet.includes('parcelsOf(rows).map(exportParcel)'));
  assert.match(sheet, /'استلم الكل'/);
  assert.match(sheet, /'مرتجع الكل'/);
});

test('the stages are the five the buttons move between, and the shipped state is worded «في الشحن»', () => {
  const model = read(TABS + '/cert-requests/certRequestModel.ts');
  assert.match(model, /PAID_STAGES: CertStatus\[\] = \['paid', 'in_progress', 'in_warehouse', 'shipped', 'delivered', 'returned'\]/);
  assert.match(model, /in_warehouse: \{ label: 'في المخزن'/);
  assert.match(model, /shipped: +\{ label: 'في الشحن'/);
});
