'use strict';
/**
 * «ايقونة البحث عن شهادة يكتب كود الشهادة تفتح توثيقها … ويشمل اي شهادة بتطلع من السيستم وكله ليه كود»
 * (15 Oct 2026).
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const { verifyCertificate, cleanCode } = require('../lib/certificateVerification');
const read = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');

const dbWith = ({ course = null, external = null, replaced = null } = {}) => ({
  seen: [],
  async query(sql, params) {
    this.seen.push({ sql: String(sql).replace(/\s+/g, ' '), params });
    if (/FROM course_completions/.test(sql)) return [[course]];
    if (/FROM certificate_requests/.test(sql)) return [[external]];
    if (/FROM certificate_lifecycle_events/.test(sql)) return [[replaced]];
    return [[]];
  },
});

test('a code is cleaned and a malformed one never reaches the database', async () => {
  assert.equal(cleanCode(' psy-c-ab 12cd34 '), 'PSY-C-AB12CD34');
  const db = dbWith();
  assert.equal(await verifyCertificate(db, "x' OR 1=1 --"), null);
  assert.equal(await verifyCertificate(db, 'ab'), null);
  assert.equal(db.seen.length, 0);
});

test('the institute\'s own certificate: valid, with the English name, the hours and the date', async () => {
  const db = dbWith({ course: { certificate_code: 'CERT-1', completed_at: '2026-10-13T06:00:00Z', status: 'active', name_ar: 'أحمد', name_en: 'Ahmed', course_ar: 'دبلومة', course_en: 'Diploma', hours_count: '60.00' } });
  const found = await verifyCertificate(db, 'cert-1');
  assert.deepEqual([found.kind, found.state, found.hours, found.holderEn, found.subjectEn], ['course', 'valid', 60, 'Ahmed', 'Diploma']);
  const revoked = await verifyCertificate(dbWith({ course: { certificate_code: 'CERT-1', status: 'revoked', name_ar: 'أ', course_ar: 'د' } }), 'CERT-1');
  assert.equal(revoked.state, 'revoked');
});

test('a certificate arranged with another body: valid once issued, pending before, never an id number', async () => {
  const row = status => ({ certificate_code: 'PSY-C-AAAA111122', type: 'AIN_SHAMS', custom_name: null, status, issued_at: '2026-10-01T00:00:00Z', requested_at: '2026-09-01T00:00:00Z', name_ar: 'منى', name_en: null, course_ar: 'دورة', course_en: null, id_number: '29901010101010' });
  const issued = await verifyCertificate(dbWith({ external: row('DELIVERED') }), 'PSY-C-AAAA111122');
  assert.deepEqual([issued.kind, issued.state, issued.title], ['external', 'valid', 'شهادة جامعة عين شمس']);
  const waiting = await verifyCertificate(dbWith({ external: row('PAID') }), 'PSY-C-AAAA111122');
  assert.deepEqual([waiting.state, waiting.statusText, waiting.issuedAt], ['pending', 'قيد الإصدار', null]);
  assert.ok(!JSON.stringify(issued).includes('29901010101010'), 'the id number is never in the answer');
  const named = await verifyCertificate(dbWith({ external: { ...row('ISSUED'), custom_name: 'شهادة الأزهر' } }), 'PSY-C-AAAA111122');
  assert.equal(named.title, 'شهادة الأزهر');
});



test('a deleted or replaced institute certificate never reads as valid through the request it came from (review, 17 Dec 2026)', async () => {
  const issuedRequest = { certificate_code: 'MAHADAB12CD', type: 'INSTITUTE', status: 'ISSUED', name_ar: 'أحمد', course_ar: 'دبلومة' };
  const deleted = await verifyCertificate(dbWith({ course: { certificate_code: 'MAHADAB12CD', status: 'revoked', deleted_at: '2026-12-01', name_ar: 'أحمد' }, external: issuedRequest }), 'MAHADAB12CD');
  assert.equal(deleted.state, 'revoked');
  const replaced = await verifyCertificate(dbWith({ replaced: { replaced: 1 }, external: issuedRequest }), 'MAHADAB12CD');
  assert.deepEqual([replaced.kind, replaced.state], ['course', 'revoked']);
  const db = dbWith({ external: issuedRequest });
  assert.equal((await verifyCertificate(db, 'MAHADAB12CD')).state, 'valid', 'a request never replaced stays valid');
  assert.ok(!/WHERE[^]*deleted_at IS NULL AND/.test(db.seen[0].sql), 'a deleted certificate is read, not skipped');
});
