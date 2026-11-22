'use strict';
/** The rules of «قاعدة العملاء» that are not drawing (admin/pages/dashboard/tabs/client-db/clientDbRules.ts): how a row is named and coloured, the page request, the export line. */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const load = t => {
  const r = renderAdmin('admin/pages/dashboard/tabs/client-db/clientDbRules.ts');
  if (!r) { t.skip('admin dependencies are not installed here'); return null; }
  return r.module;
};
const row = over => ({ id: 'a', clientCode: 'C1', name: 'س', phone: '1', email: '', type: 'subscriber', clientType: null, subType: 'online', status: '', branch: 'ONLINE_EGYPT', createdAt: '2026-11-20T10:00:00.000Z', totalPaid: 5, assignedSalesName: '', courseNames: '', courseIds: [], ...over });

test('a client\'s kind comes from its type, then from its branch', t => {
  const m = load(t); if (!m) return;
  assert.equal(m.getSubType('X', 'QATAMIYA'), 'regular');
  assert.equal(m.getSubType('X', 'DAQQI_OLD'), 'daqqi');
  assert.equal(m.getSubType('X', 'LEAD_INTL_NEW'), 'online');
  assert.equal(m.getSubType('', null), 'online');
  assert.equal(m.getSubType('OTHER', null), 'online');
  assert.equal(m.getSubType('TAGAMOA', null), 'daqqi');
  assert.equal(m.getSubType('daqqi', null), 'daqqi');
  assert.equal(m.getSubType('QATAMIYA', null), 'regular');
  assert.equal(m.getSubType('SOMETHING', null), 'online');
});

test('a row is named by its type, a site sign-up as unclassified, a lead without a type as a prospect', t => {
  const m = load(t); if (!m) return;
  assert.deepEqual(m.describeRow(row({ clientType: 'ONLINE_SAUDI_NEW' })), { isRegistration: false, typeLabel: 'أونلاين سعودي جديد', typeColor: 'bg-sky-100 text-sky-700', entityLabel: 'مشترك' });
  assert.deepEqual(m.describeRow(row({ type: 'registration', subType: null })), { isRegistration: true, typeLabel: 'تسجيل موقع', typeColor: 'bg-slate-100 text-slate-700', entityLabel: 'لم يُصنَّف بعد' });
  assert.deepEqual(m.describeRow(row({ type: 'lead', subType: null })), { isRegistration: false, typeLabel: 'عميل محتمل', typeColor: 'bg-amber-100 text-amber-700', entityLabel: 'عميل محتمل' });
  assert.equal(m.describeRow(row({ subType: 'daqqi' })).typeLabel, 'مشترك الدقي');
});

test('the page request carries the type and sort always, a branch and a course when chosen, and a search only from two letters', t => {
  const m = load(t); if (!m) return;
  const base = { type: 'all', sort: 'date_desc', branch: '', course: '', q: '' };
  assert.equal(m.clientDbPageQuery(base, 0), 'type=all&sort=date_desc&limit=50&offset=0');
  assert.equal(m.clientDbPageQuery({ ...base, branch: 'DAQQI', course: 'c-1', q: 'ab' }, 2), 'type=all&sort=date_desc&limit=50&offset=100&branch=DAQQI&course=c-1&q=ab');
  assert.equal(m.clientDbPageQuery({ ...base, q: 'a' }, 0), 'type=all&sort=date_desc&limit=50&offset=0');
});

test('a server row becomes a screen row: a client gets its sub-type, a lead and a sign-up none', t => {
  const m = load(t); if (!m) return;
  const { type, subType, ...server } = row();
  assert.equal(m.rowFromServer({ ...server, kind: 'subscriber' }).subType, 'online');
  assert.equal(m.rowFromServer({ ...server, kind: 'lead' }).subType, null);
  assert.equal(m.rowFromServer({ ...server, kind: 'registration' }).type, 'registration');
  assert.equal(m.rowKeyOf({ type: 'lead', id: '7' }), 'lead-7');
});

test('the export line has the header\'s fourteen columns, the type as «label - kind», and the picture links last', t => {
  const m = load(t); if (!m) return;
  const line = m.exportLine(row({ clientType: 'DAQQI_NEW', nameEn: 'Sara', nationalId: '123', personalPhotoUrl: 'p', idPhotoUrl: 'i', assignedSalesName: 'م', courseNames: 'a, b' }));
  assert.equal(line.length, m.EXPORT_HEADER.length);
  assert.equal(line[4], 'دقي جديد - مشترك');
  assert.deepEqual(line.slice(-4), ['Sara', '123', 'p', 'i']);
  assert.equal(m.exportLine(row({ type: 'lead', subType: null }))[4], 'عميل محتمل');
  assert.equal(m.phonesOf([row({ phone: '1' }), row({ phone: '' }), row({ phone: '3' })]), '1\n3');
});
