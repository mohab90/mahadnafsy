'use strict';
/** 28 Nov 2026, the owner: «شهادات المخزن» — the warehouse sheet's «دولي 26» and «محلي 26» read as they are laid out, each certificate tied to one client or flagged, and a tab
 * inside the certificates desk with «دولي فقط / محلي فقط / الاتنين». */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const sheet = require('../lib/warehouseSheet');

const read = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');

test('the CSV keeps quoted commas, quotes and line breaks inside one cell', () => {
  assert.deepEqual(sheet.parseCsv('"a","b, c"\r\n"x ""y""","line1\nline2"\n'), [['a', 'b, c'], ['x "y"', 'line1\nline2']]);
});

test('a day is read whichever way round it was typed, and a day that does not exist is no day', () => {
  assert.equal(sheet.parseDay('18/8/2026'), '2026-08-18');
  assert.equal(sheet.parseDay('2026/09/16'), '2026-09-16');
  assert.equal(sheet.parseDay('31/2/2026'), null);
  assert.equal(sheet.parseDay('بعت واتس'), null);
});

test('«دولي 26»: name, course, type, number, address, then every follow-up cell as notes; a line that starts with a date is read in the local layout', () => {
  const rows = sheet.sheetRows('INTERNATIONAL', [
    ['الاسم', 'الكورس', 'نوع الشهاده', 'الرقم', 'العنوان', 'متابعه'],
    ['ياسمين عمر بابكر ', 'التخاطب', 'تضامن 25', '966507500161', '', 'لسه ما امتحنتش', '2026/10/11', 'بعت واتس', '', ''],
    ['', '', '', '', '', ''],
    ['2026/10/07', 'رفيده عبد الجليل', 'بورد', '', 'بعت واتس', '966503157847', 'مكة المكرمة'],
  ]);
  assert.equal(rows.length, 2, 'the empty line is skipped');
  assert.deepEqual(rows[0], { sheet: 'INTERNATIONAL', sheetRow: 2, entryDate: null, clientName: 'ياسمين عمر بابكر', course: 'التخاطب', certificateType: 'تضامن 25',
    phone: '966507500161', address: '', notes: 'لسه ما امتحنتش | 2026/10/11 | بعت واتس' });
  assert.equal(rows[1].sheetRow, 4, 'the line in the sheet, not the index among kept rows');
  assert.deepEqual([rows[1].clientName, rows[1].phone, rows[1].address, rows[1].entryDate, rows[1].notes], ['رفيده عبد الجليل', '966503157847', 'مكة المكرمة', '2026-10-07', 'بعت واتس']);
});

test('«محلي 26»: date, name, type, course, note, number, address; an address that is only a date is a follow-up, and «0» is no number', () => {
  const [a, b] = sheet.sheetRows('LOCAL', [
    ['التاريخ', 'الاسم', 'نوع الشهاده', 'اسم الكورس', 'ملاحظه', 'رقم', 'عنوان'],
    ['18/8/2026', 'نادر ابراهيم السيد محمود', 'خارجية', 'تربيه خاصه', 'بعت واتس', '1060880132', '', '2026/09/29 بعت واتس'],
    ['2026/10/07', 'اكرم محمد صالح احمد', 'خارجيه', 'اخصائى نفسي', 'بعت واتس', '0', '2026/10/12'],
  ]);
  assert.deepEqual([a.entryDate, a.course, a.certificateType, a.phone, a.notes], ['2026-08-18', 'تربيه خاصه', 'خارجية', '1060880132', 'بعت واتس | 2026/09/29 بعت واتس']);
  assert.deepEqual([b.phone, b.address, b.notes], ['', '', 'بعت واتس | 2026/10/12']);
});

test('a name key forgives the spelling: hamza, taa marbuta, alef maqsura, «عبد الله», «ابو بكر» and a title', () => {
  assert.equal(sheet.nameKey('م / ماجد عبد الله أبو بكر'), sheet.nameKey('ماجد عبدالله ابوبكر'));
  assert.equal(sheet.nameKey('أميره سعد إبراهيم'), sheet.nameKey('اميرة سعد ابراهيم'));
  assert.equal(sheet.nameKey('مى عبد الحليم'), sheet.nameKey('مي عبدالحليم'));
});

test('a name finds the whole name, or a three-word name that starts the other, and never a two-word one', () => {
  const index = sheet.buildNameIndex([
    { id: 'c1', name: 'رانا ممدوح حسن علي' }, { id: 'c2', name: 'منه سعيد', name_ar: null }, { id: 'c3', name: 'Huda', name_ar: 'هدى هشام محمد' },
  ]);
  assert.deepEqual(sheet.idsByName(index, 'رانا ممدوح حسن'), ['c1']);
  assert.deepEqual(sheet.idsByName(index, 'رانا ممدوح حسن علي سالم'), ['c1']);
  assert.deepEqual(sheet.idsByName(index, 'رانا ممدوح حسنين'), [], 'a word is a word, not its first letters');
  assert.deepEqual(sheet.idsByName(index, 'منه سعيد'), ['c2'], 'the whole name, even short');
  assert.deepEqual(sheet.idsByName(index, 'منه'), []);
  assert.deepEqual(sheet.idsByName(index, 'هدى هشام محمد'), ['c3'], 'the Arabic name counts too');
});

test('the decision: one client by number, the name breaking a tie, several → AMBIGUOUS, a lead alone → LEAD_ONLY, nothing → UNMATCHED', () => {
  assert.deepEqual(sheet.decide({ phoneIds: ['a'], nameIds: [] }), { status: 'MATCHED', by: 'PHONE', subscriberId: 'a', candidates: [], leadId: null });
  assert.equal(sheet.decide({ phoneIds: ['a'], nameIds: ['a'] }).by, 'PHONE_AND_NAME');
  assert.equal(sheet.decide({ phoneIds: ['a'], nameIds: ['b'] }).subscriberId, 'a', 'the number wins over another name');
  assert.deepEqual(sheet.decide({ phoneIds: ['a', 'b'], nameIds: ['b'] }), { status: 'MATCHED', by: 'PHONE_AND_NAME', subscriberId: 'b', candidates: [], leadId: null });
  assert.deepEqual(sheet.decide({ phoneIds: ['a', 'b'], nameIds: [] }).candidates, ['a', 'b']);
  assert.equal(sheet.decide({ phoneIds: ['a', 'b'], nameIds: [] }).status, 'AMBIGUOUS');
  assert.equal(sheet.decide({ nameIds: ['x'] }).by, 'NAME');
  assert.equal(sheet.decide({ nameIds: ['x', 'y'] }).status, 'AMBIGUOUS');
  assert.equal(sheet.decide({ leadId: 'L1' }).status, 'LEAD_ONLY');
  assert.deepEqual(sheet.decide({}), { status: 'UNMATCHED', by: null, subscriberId: null, candidates: [], leadId: null });
});

test('29 Nov 2026: the sheet certificates sit in the external certificates tabs in the same row — the client on the system as the name, «ربط بعميل» for one not tied — with «دولي فقط / محلي فقط / الاتنين»', () => {
  const desk = read('admin/pages/dashboard/tabs/cert-requests/ExternalCertificatesDesk.tsx');
  assert.match(desk, /const SHEET_KINDS = \[\['all', 'الاتنين'\], \['INTERNATIONAL', 'دولي فقط'\], \['LOCAL', 'محلي فقط'\]\] as const;/);
  assert.match(desk, /<SheetCertCard key=\{row\.id\}/);
  const card = read('admin/pages/dashboard/tabs/cert-requests/SheetCertCard.tsx');
  assert.match(card, /\{client \? \([\s\S]*client\.name[\s\S]*\) : \([\s\S]*row\.clientName/, 'the client on the system is the name; the sheet name only for one not tied');
  assert.match(card, /\{!client && \([\s\S]*data-testid="sheet-link-client"[\s\S]*ربط بعميل/);
  for (const gone of ['مش لاقيين العميل', 'ليد بس', 'سطر ']) assert.equal(card.includes(gone), false, 'no extra: ' + gone);
  assert.equal(fs.existsSync(path.join(__dirname, '..', '..', 'admin/pages/dashboard/tabs/cert-requests/WarehouseSheetPanel.tsx')), false, 'the separate screen is gone');
  assert.equal(read('api/lib/registerRoutes.js').includes("'../routes/warehouse-certificates'"), true);
});

test('a re-import keeps what the desk did: the status, the shipping and a client tied by hand', () => {
  const lib = read('api/lib/warehouseSheet.js');
  // a line is found by its person and certificate, not its row (6 Dec 2026: the behaviour is in aReimportedWarehouseSheetKeepsEachCertificateOnItsPerson.integration)
  assert.ok(lib.includes('UPDATE warehouse_sheet_certificates SET sheet_row = ?, entry_date'));
  assert.equal(/DELETE FROM warehouse_sheet_certificates/.test(lib), false, 'nothing is deleted');
  for (const column of ['match_status', 'subscriber_id', 'candidate_ids']) assert.ok(lib.includes(`${column} = IF(linked_by IS NULL, ?, ${column})`), column);
  assert.equal(/status = VALUES\(status\)/.test(lib), false, 'the status is never overwritten');
});

test('the import tool is a dry run unless --apply, and backs up the rows it replaces', () => {
  const tool = read('api/tools/import-warehouse-certificates.cjs');
  assert.match(tool, /const APPLY = process\.argv\.includes\('--apply'\)/);
  assert.match(tool, /if \(!APPLY\) \{ console\.log\('nothing written/);
  assert.ok(tool.indexOf('warehouse-certificates-backup-') < tool.indexOf('await replaceSheets('), 'the backup is written before anything is replaced');
});
