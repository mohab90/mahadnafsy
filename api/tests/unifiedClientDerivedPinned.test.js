'use strict';
/**
 * The client's page (admin/pages/UnifiedClientPage.tsx): who it is about, what the address asks it to open, the link a rep copies and the header's figures were written
 * in the component. They are pure rules (unified-client/clientDerived.ts), run here at their edges: a certificate request for a lead is nothing, a blank is not «undefined».
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');

const m = bundle('admin/pages/unified-client/clientDerived.ts');
const skip = !m && 'admin dependencies are not installed here';

test('the page is about the client’s own record, falling back to the lead it came from, and the code falls back to the id', { skip }, () => {
  const sub = { id: 's1', name: 'منى', phone: '0100', email: '', clientCode: 'C-9', branch: 'ONLINE_EGYPT' };
  const lead = { id: 'l1', name: 'منى القديمة', phone: '0111', email: 'l@x.c', clientCode: 'L-1', branch: 'DAQQI' };
  assert.deepEqual(m.clientIdentity(sub, lead), { name: 'منى', phone: '0100', email: '', code: 'C-9', branch: 'ONLINE_EGYPT' }, 'an empty email of the client is theirs, not the lead’s only when undefined');
  assert.deepEqual(m.clientIdentity(undefined, lead), { name: 'منى القديمة', phone: '0111', email: 'l@x.c', code: 'L-1', branch: 'DAQQI' });
  assert.equal(m.clientIdentity({ id: 's2' }, undefined).code, 's2');
  assert.equal(m.clientIdentity(undefined, { id: 'l2' }).code, 'l2');
  assert.deepEqual(m.clientIdentity(undefined, undefined), { name: '', phone: '', email: '', code: '', branch: undefined });
});

test('the address asks for the certificate payment of a client, for a booking, or for nothing', { skip }, () => {
  assert.deepEqual(m.payIntent('?pay=cert:req-7', true, false), { kind: 'certificate', certReqId: 'req-7' });
  assert.equal(m.payIntent('?pay=cert:req-7', false, true), null, 'a lead has no certificate to pay');
  assert.deepEqual(m.payIntent('?pay=now', true, false), { kind: 'booking' });
  assert.deepEqual(m.payIntent('?pay=now', false, true), { kind: 'booking' });
  assert.equal(m.payIntent('?pay=now', false, false), null, 'nobody to book');
  for (const s of ['', '?x=1', '?pay=', '?pay=cert:', '?pay=later']) assert.equal(m.payIntent(s, true, true), null, s);
  assert.equal(m.payIntent('?a=1&pay=cert:abc:def', true, false).certReqId, 'abc:def');
});

test('the copied link is this app’s address without the page’s last segment, then the client’s code; the header counts a lead’s one course', { skip }, () => {
  assert.equal(m.clientLinkOf('https://x.test', '/client/C-9', 'C-9'), 'https://x.test/client#/client/C-9');
  assert.equal(m.clientLinkOf('https://x.test', '/', 'C-9'), 'https://x.test/#/client/C-9');
  assert.deepEqual(m.heroFigures({ isSub: true, subPaid: 5000, leadPaidEGP: 1, enrolledCourseCount: 3, hasLeadCourse: true }), { paid: 5000, courses: 3 });
  assert.deepEqual(m.heroFigures({ isSub: false, subPaid: 5000, leadPaidEGP: 800, enrolledCourseCount: 0, hasLeadCourse: true }), { paid: 800, courses: 1 });
  assert.deepEqual(m.heroFigures({ isSub: false, subPaid: 0, leadPaidEGP: 0, enrolledCourseCount: 0, hasLeadCourse: false }), { paid: 0, courses: 0 });
});

test('the overdue strip says one instalment in the singular, counts the rest, and is not drawn at zero', t => {
  const { renderAdmin } = require('./_renderAdmin');
  let r = null;
  try { r = renderAdmin('admin/pages/unified-client/OverdueInstallmentsBanner.tsx', { automaticJsx: true }); } catch { r = null; }
  if (!r) return t.skip('admin dependencies are not installed here');
  const draw = count => r.markup(r.React.createElement(r.module.OverdueInstallmentsBanner, { count, onOpen() {} }));
  assert.match(draw(1), /لدى هذا العميل 1 قسط متأخر/);
  assert.match(draw(3), /3 أقساط متأخرة/);
  assert.match(draw(3), /عرض الأقساط/);
  assert.equal(draw(0), '');
  assert.equal(draw(-1), '');
});
