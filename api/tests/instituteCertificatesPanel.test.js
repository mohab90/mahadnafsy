'use strict';
// «شهادات المعهد» (the desk's list of the free certificates): its rules, the row it draws and the query it asks with, pinned with known rows.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const rules = renderAdmin('admin/pages/dashboard/tabs/institute-certificates/instituteCertificateRules.ts');
const rowView = renderAdmin('admin/pages/dashboard/tabs/institute-certificates/InstituteCertificateRow.tsx', { automaticJsx: true });
const hook = renderAdmin('admin/pages/dashboard/tabs/institute-certificates/useInstituteCertificates.ts');
const skip = !rules && 'admin dependencies are not installed';

const row = (over = {}) => ({
  id: 'c1', code: 'MHD-0001', issuedAt: '2026-11-10T09:00:00Z', status: 'READY', statusAt: null, statusBy: null, downloadedAt: null, downloads: 0,
  printedAt: null, printedBy: null, printCount: 0, isTrack: false, subscriberId: 's1', subscriberName: 'منى أحمد', nameEn: 'Mona Ahmed', phone: '01012345678',
  clientCode: 'C-9', branch: 'ONLINE_EGYPT', courseTitle: 'الإرشاد الأسري', nationalId: null, personalPhotoUrl: null, idPhotoUrl: null,
  courseTitleEn: 'Family Counselling', missing: [], printed: { name: 'Mona Ahmed', course: 'Family Counselling', duration: '40 hours', trainer: '' },
  edits: { nameEn: null, courseEn: null, duration: null, trainer: null }, ...over,
});

test('ready means nothing English is missing; edited means the desk changed any of the four', { skip }, () => {
  const { isReady, isEdited } = rules.module;
  assert.equal(isReady(row()), true);
  assert.equal(isReady(row({ missing: ['اسم الكورس بالإنجليزي'] })), false);
  assert.equal(isReady({}), true, 'a reply without the list is ready, as before');
  assert.equal(isEdited(row()), false);
  for (const key of ['nameEn', 'courseEn', 'duration', 'trainer']) assert.equal(isEdited(row({ edits: { nameEn: null, courseEn: null, duration: null, trainer: null, [key]: 'x' } })), true, key);
  assert.equal(isEdited({}), false);
});

test('the print and download lines say the day, the count above one and who printed', { skip }, () => {
  const { printedLine, downloadedLine } = rules.module;
  assert.equal(printedLine(row()), null);
  assert.equal(printedLine(row({ printedAt: '2026-11-12T10:00:00Z', printCount: 1 })), 'اتطبعت من الشركة 2026-11-12');
  assert.equal(printedLine(row({ printedAt: '2026-11-12T10:00:00Z', printCount: 3, printedBy: 'هبة' })), 'اتطبعت من الشركة 2026-11-12 · 3× · هبة');
  assert.equal(downloadedLine(row()), null);
  assert.equal(downloadedLine(row({ downloadedAt: '2026-11-13T00:30:00Z', downloads: 2 })), 'العميل نزّلها 2026-11-13 · 2×');
  // 23:30 UTC is already the next day in Cairo.
  assert.equal(downloadedLine(row({ downloadedAt: '2026-11-12T23:30:00Z', downloads: 1 })), 'العميل نزّلها 2026-11-13');
});

test('a print counts once more and moves only a READY certificate to «اتطبعت»', { skip }, () => {
  const { afterPrint } = rules.module;
  const now = '2026-11-18T10:00:00.000Z';
  assert.deepEqual([afterPrint(row({ printCount: 0 }), now).printCount, afterPrint(row(), now).status], [1, 'PRINTED']);
  assert.equal(afterPrint(row({ status: 'SHIPPED', printCount: 2 }), now).status, 'SHIPPED');
  assert.equal(afterPrint(row({ status: 'SHIPPED', printCount: 2 }), now).printCount, 3);
  assert.equal(afterPrint({ status: 'READY' }, now).printCount, 1, 'a row with no count starts at one');
  assert.equal(afterPrint(row(), now).printedAt, now);
});

test('the Excel row carries the whole file, the stage in words and «لسه» for a certificate nobody downloaded', { skip }, () => {
  const { exportRow, EXPORT_COLUMNS } = rules.module;
  const out = exportRow(row());
  assert.equal(out.client, 'منى أحمد'); assert.equal(out.status, 'جاهزة'); assert.equal(out.downloaded, 'لسه'); assert.equal(out.issuedAt, '2026-11-10');
  assert.match(out.link, /MHD-0001/); assert.equal(out.nationalId, '');
  assert.equal(exportRow(row({ downloadedAt: '2026-11-13T09:00:00Z' })).downloaded, '2026-11-13');
  assert.equal(exportRow(row({ branch: null })).branch, '');
  for (const column of EXPORT_COLUMNS) assert.ok(column.key in out, column.key);
});

test('the list is asked for with only the filters that are set', { skip }, () => {
  const { certificatesQuery } = hook.module;
  assert.equal(certificatesQuery({ page: 1 }), 'page=1');
  assert.equal(certificatesQuery({ page: 3, q: 'منى', stage: 'READY', branch: '', printed: 'no', downloaded: 'yes' }), 'page=3&q=%D9%85%D9%86%D9%89&stage=READY&printed=no&downloaded=yes');
  // «شهادات المعهد للدقي» (25 Nov 2026): the Dokki list asks with its scope and the round chosen; the online one never sends a round.
  assert.equal(certificatesQuery({ page: 1, scope: 'dokki', round: 'dr-1' }), 'page=1&scope=dokki&round=dr-1');
  assert.equal(certificatesQuery({ page: 1, scope: 'online', round: 'dr-1' }), 'page=1');
});

test('a ready row offers print, full design and WhatsApp; one with something missing says what and opens the edit instead', { skip: skip || !rowView }, () => {
  const { InstituteCertificateRow } = rowView.module;
  const draw = props => rowView.markup(rowView.React.createElement('table', null, rowView.React.createElement('tbody', null,
    rowView.React.createElement(InstituteCertificateRow, { selected: false, busy: false, onToggle() {}, onMove() {}, onShip() {}, onPrinted() {}, onEdit() {}, onOpenClient() {}, ...props }))));
  const ready = draw({ row: row() });
  assert.match(ready, /منى أحمد/); assert.match(ready, /Family Counselling/); assert.match(ready, /wa\.me\//); assert.match(ready, /MHD-0001/);
  assert.match(ready, /لسه ما اتطبعتش من الشركة/); assert.match(ready, /العميل لسه منزّلهاش/); assert.doesNotMatch(ready, /ناقص:/);
  // 30 Nov 2026: its status, and the buttons of its place — online: في الشحن, then العميل استلم or مرتجع; Dokki: في الفرع, then العميل استلم.
  for (const label of ['جاهزة', 'في الشحن', 'العميل استلم', 'مرتجع']) assert.match(ready, new RegExp(label));
  assert.doesNotMatch(ready, /في الفرع/);
  const at = html => Object.fromEntries([...html.matchAll(/<button type="button"([^>]*)data-testid="institute-move-(\w+)"/g)].map(m => [m[2], !/disabled=""/.test(m[1])]));
  assert.deepEqual(at(ready), { SHIPPED: true, DELIVERED: false, RETURNED: false });
  assert.deepEqual(at(draw({ row: row({ branch: 'DAQQI' }) })), { AT_BRANCH: true, DELIVERED: false });
  assert.deepEqual(at(draw({ row: row({ status: 'SHIPPED' }) })), { SHIPPED: false, DELIVERED: true, RETURNED: true });
  assert.doesNotMatch(ready, /شركة الشحن ·/, 'no shipping line before it is sent');
  const shipped = draw({ row: row({ status: 'SHIPPED', governorate: 'الجيزة', shippedAt: '2026-11-25', shippingAddress: '14 شارع التحرير' }) });
  assert.match(shipped, /شركة الشحن · الجيزة · 2026-11-25/);
  const missing = draw({ row: row({ missing: ['المدة', 'المحاضر'] }) });
  assert.match(missing, /ناقص: المدة، المحاضر — اضغط «تعديل» وكمّله/);
  assert.doesNotMatch(missing, /wa\.me\//, 'a certificate that is not ready is not shared');
  assert.doesNotMatch(missing, /target="_blank"[^>]*class="[^"]*bg-indigo-600/, 'and its print is not a link');
  const track = draw({ row: row({ isTrack: true, printedAt: '2026-11-12T10:00:00Z', printCount: 2, edits: { nameEn: 'X', courseEn: null, duration: null, trainer: null } }) });
  assert.match(track, /🧭 مسار: /); assert.match(track, /اتطبعت من الشركة 2026-11-12 · 2×/); assert.match(track, /اتعدّلت يدوياً/);
  assert.match(draw({ row: row(), selected: true }), /bg-amber-50"/);
});
