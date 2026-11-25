'use strict';
/** 23 Nov 2026: beside every additional certificate «في المخزن» and «في الشحن» (a dialog with the address and the governorate, both required), a «شركة الشحن» tab with its filters, export and
 * «تم التسليم», and «فلتر المخزن». No «من غير سداد» tab is left on any certificates screen. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');
const TABS = 'admin/pages/dashboard/tabs';

test('every certificate card carries the warehouse and the shipping buttons, and the dialog holds the required address and the 27 governorates', () => {
  const card = read(`${TABS}/cert-requests/CertRequestCard.tsx`);
  assert.match(card, /data-testid="cert-warehouse"[\s\S]*في المخزن/);
  assert.match(card, /data-testid="cert-ship"[\s\S]*في الشحن/);
  const dialog = read(`${TABS}/cert-requests/ShippingDialog.tsx`);
  assert.match(dialog, /عنوان العميل بالتفصيل \*/);
  assert.match(dialog, /المحافظة \*/);
  assert.match(dialog, /EGYPT_GOVERNORATES\.map/);
  assert.match(dialog, /useState\(row\.shippedAt \|\| cairoDateOnly\(\)\)/, 'the day is today, editable');
  assert.match(dialog, /disabled=\{saving \|\| !ready\}/);
});

test('the desk has the «شركة الشحن» tab and the warehouse filter, and no tab is called «من غير سداد»', () => {
  const tab = read(`${TABS}/CertRequestsTab.tsx`);
  assert.match(tab, /\['shipping', 'شركة الشحن', undefined\]/);
  assert.match(tab, /data-testid="warehouse-filter"[\s\S]*فلتر المخزن/);
  for (const file of ['CertRequestsTab.tsx', 'InstituteCertificatesPanel.tsx', 'DokkiCertificateRequestsPanel.tsx', 'ExtraRequestsPanel.tsx', 'cert-requests/CertRequestFilters.tsx']) {
    assert.equal(read(`${TABS}/${file}`).includes('من غير سداد'), false, file);
  }
});

test('the shipping sheet shows the columns, filters by state, governorate and day, exports Excel and CSV, and marks a delivery', () => {
  const sheet = read(`${TABS}/cert-requests/ShippingSheetPanel.tsx`);
  for (const text of ['اسم العميل', 'التليفون', 'الاسم بالإنجليزي على الشهادة', 'الكورس', 'العنوان', 'المحافظة', 'تاريخ الإرسال للشحن', 'الحالة']) assert.ok(sheet.includes(text), text);
  assert.match(sheet, /aria-label="المحافظة"/);
  assert.match(sheet, /type="date"/);
  assert.match(sheet, /exportToExcel\(/);
  assert.match(sheet, /exportCSV\(/);
  assert.match(sheet, /data-testid="mark-delivered"/);
  assert.match(sheet, /all: '1'/, 'the export is the whole match, not the page');
});

test('the flow puts the warehouse after «موجودة في الشركة», and the shipped state is worded «في الشحن»', () => {
  const model = read(`${TABS}/cert-requests/certRequestModel.ts`);
  assert.match(model, /'issued', 'in_warehouse', 'at_branch', 'shipped', 'delivered'/);
  assert.match(model, /in_warehouse: \{ label: 'في المخزن'/);
  assert.match(model, /shipped: +\{ label: 'في الشحن'/);
});
