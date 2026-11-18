'use strict';
/**
 * The client's page (admin/pages/UnifiedClientPage.tsx) was 698 lines; the left column, the payments tab and the merging of the contacts are parts of their own now
 * (admin/pages/unified-client/). The merge is pinned as a function, the two components are drawn.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const load = (file, options = {}) => renderAdmin(`admin/pages/unified-client/${file}`, { automaticJsx: true, ...options });

test('the contacts of both records and the ones just saved come newest first, each marked with its source', t => {
  const r = load('clientDerived.ts');
  if (!r) return t.skip('admin dependencies are not installed here');
  const lead = { communications: [{ id: 'l1', date: '2026-11-01T10:00:00Z', type: 'call', notes: 'ليد' }] };
  const subscriber = { communications: [{ id: 's1', date: '2026-11-05T10:00:00Z', type: 'call', notes: 'مشترك' }] };
  const merged = r.module.mergeCommunications(lead, subscriber, [{ id: 'n1', date: '2026-11-09T10:00:00Z', type: 'note', notes: 'لسه متسجل' }]);
  assert.deepEqual(merged.map(c => c.id), ['n1', 's1', 'l1']);
  assert.deepEqual(merged.map(c => c._src), ['subscriber', 'subscriber', 'lead']);
  assert.deepEqual(r.module.mergeCommunications(undefined, undefined, []), []);
});

test('a consultation is the person\'s by name or by phone, and a round is theirs when they are seated in it', t => {
  const r = load('clientDerived.ts');
  if (!r) return t.skip('admin dependencies are not installed here');
  const consultations = [{ clientName: ' منى أحمد ', clientPhone: '0100' }, { clientName: 'اسم تاني', clientPhone: '0111' }, { clientName: 'ثالث', clientPhone: undefined }];
  assert.equal(r.module.consultationsOf(consultations, 'منى أحمد', '').length, 1, 'by name, ignoring case and spaces');
  assert.equal(r.module.consultationsOf(consultations, 'مش هو', '0111').length, 1, 'by phone');
  assert.equal(r.module.consultationsOf(consultations, 'مش هو', '').length, 0, 'an empty phone matches nobody');
  const rounds = [{ id: 'r1', attendees: [{ subscriberId: 's1' }] }, { id: 'r2', attendees: [{ subscriberId: 's2' }] }];
  assert.deepEqual(r.module.roundsOfClient(rounds, 's1').map(x => x.id), ['r1']);
  assert.deepEqual(r.module.roundsOfClient(rounds, undefined), []);
  assert.deepEqual(r.module.roundsOfClient(undefined, 's1'), []);
});

test('the payments tab of a lead shows the heading with the count and the lead\'s payments panel', t => {
  const r = load('UnifiedClientPaymentsTab.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const payments = { subHistory: [], leadPayments: [{ id: 'p1', amount: 500, currency: 'EGP', at: '2026-11-01', paymentType: 'COURSE' }], showLeadPayForm: false, openLeadPaymentForm() {} };
  const html = r.markup(r.React.createElement(r.module.UnifiedClientPaymentsTab, { isSub: false, clientName: 'ليد', courses: [], bundles: [], payments, proofs: {}, notify() {}, canCorrectPayments: false, onPaymentsChanged() {} }));
  assert.match(html, /الدفعات والمعاملات/);
  assert.match(html, /id="section-payments"/);
  assert.match(html, /<span[^>]*>1<\/span>/, 'the count of the lead\'s payments');
});
