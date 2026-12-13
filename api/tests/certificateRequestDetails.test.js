'use strict';
/** 23 Nov 2026: an additional certificate asked for by an employee carries the client's English name (Latin, two words at least) and the course's start and end dates — the server's
 * rule (lib/certificateRequestDetails.js) and the form's (admin/components/payment-modal/certificateDetails.ts) say the same things, in Arabic. */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { checkCertificateRequestDetails } = require('../lib/certificateRequestDetails');

const TODAY = '2026-11-23';
const check = (change = {}) => checkCertificateRequestDetails({ nameEn: 'Mona Ali Hassan', startDate: '2026-08-01', endDate: '2026-10-01', ...change }, { today: TODAY });

test('a full English name and a start and end date pass, and the name is kept as typed', () => {
  const ok = check();
  assert.equal(ok.ok, true);
  assert.deepEqual([ok.nameEn, ok.startDate, ok.endDate], ['Mona Ali Hassan', '2026-08-01', '2026-10-01']);
  assert.equal(check({ startDate: '2026-10-01', endDate: '2026-10-01' }).ok, true, 'a one-day course');
  assert.equal(check({ endDate: '2027-06-01' }).ok, true, 'a course that ends in a few months');
});

// «عادي يطلبها قبل ما يبدا مفيهاش مشكله لكن مش هتتحرك وتتنفذ وتروح الجهه قبل ما يبدا» (13 Dec 2026, the owner): a certificate is asked for before its course starts;
// the hold is on moving it to the authority (routes/certificates.js, COURSE_NOT_STARTED), not on asking.
test('a certificate is asked for before its course starts, on the server and in the form alike', () => {
  const ahead = check({ startDate: '2026-12-01', endDate: '2026-12-31' });
  assert.equal(ahead.ok, true, JSON.stringify(ahead));
  assert.deepEqual([ahead.startDate, ahead.endDate], ['2026-12-01', '2026-12-31']);
  const form = fs.readFileSync(path.join(__dirname, '..', '..', 'admin/components/payment-modal/certificateDetails.ts'), 'utf8');
  assert.doesNotMatch(form, /بعد النهارده/, 'the form no longer refuses a course that starts later');
  assert.doesNotMatch(fs.readFileSync(path.join(__dirname, '..', 'lib/certificateRequestDetails.js'), 'utf8'), /COURSE_START_FUTURE/);
});

test('each missing or wrong part is refused with its own Arabic message and code', () => {
  const cases = [
    [{ nameEn: '' }, 'ENGLISH_NAME_REQUIRED'], [{ nameEn: 'Mona' }, 'ENGLISH_NAME_INVALID'], [{ nameEn: 'منى علي' }, 'ENGLISH_NAME_INVALID'], [{ nameEn: 'Mona 123 Ali' }, 'ENGLISH_NAME_INVALID'],
    [{ startDate: '' }, 'COURSE_START_REQUIRED'], [{ endDate: '' }, 'COURSE_END_REQUIRED'],
    [{ startDate: '2026-13-01' }, 'COURSE_START_INVALID'], [{ endDate: 'غدا' }, 'COURSE_END_INVALID'], [{ startDate: '1980-01-01' }, 'COURSE_START_INVALID'],
    [{ startDate: '2026-10-01', endDate: '2026-09-01' }, 'COURSE_END_BEFORE_START'], [{ endDate: '2029-01-01' }, 'COURSE_END_TOO_FAR'],
  ];
  for (const [change, code] of cases) {
    const result = check(change);
    assert.equal(result.ok, false, code);
    assert.equal(result.code, code);
    assert.match(result.error, /[؀-ۿ]/, 'in Arabic');
  }
});

test('the form says the same: the helper, its fields in the payment dialog and the draft that carries them to the server', () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');
  const helper = read('admin/components/payment-modal/certificateDetails.ts');
  for (const text of ['اكتب اسم العميل بالإنجليزي', 'اكتب تاريخ بداية الكورس', 'اكتب تاريخ نهاية الكورس', 'تاريخ نهاية الكورس لازم يكون بعد بدايته']) assert.ok(helper.includes(text), text);
  // The fields moved to their own component (26 Nov 2026), drawn for the main certificate and for an added one.
  assert.match(read('admin/components/payment-modal/PaymentItemSection.tsx'), /\{d\.certType && <CertificateDetailsFields m=\{m\} \/>\}/);
  const item = read('admin/components/payment-modal/CertificateDetailsFields.tsx');
  assert.match(item, /data-testid="cert-course-start"/);
  assert.match(item, /data-testid="cert-course-end"/);
  assert.match(read('admin/components/payment-modal/usePaymentModalModel.tsx'), /certificateDetailsIssue\(\{ nameEn: d\.nameEn, startDate: d\.courseStartDate, endDate: d\.courseEndDate \}/);
  assert.match(read('admin/components/payment-modal/paymentDraft.ts'), /courseStartDate: '',\s+courseEndDate: ''/);
});
