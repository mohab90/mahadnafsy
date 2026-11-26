'use strict';
/**
 * The owner's test, 26 Nov 2026: a sales rep recording a certificate typed the course's start and end dates and the save failed — «اكتب تاريخ بداية الكورس». The dialog asked
 * for the dates (23 Nov) and every save path dropped them: the client file and the lists sent the English name only, the lead booking not even the type, and a certificate
 * added as an extra row sent neither its course nor its name nor its dates. Each path now sends them (admin/components/payment-modal/certificateDetails.ts).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { read } = require('./support/repo');

const ROOT = path.join(__dirname, '..', '..');
let lib = null;
try {
  const esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'admin', 'lib', 'extraPaymentEntries.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent' });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  lib = module_.exports;
} catch { /* no esbuild here: skipped */ }
const skip = !lib && 'esbuild is not installed';

const draft = {
  currency: 'EGP', paymentMethod: 'كاش', date: '2026-11-26', courseId: 'c-7', nameEn: 'Mona Adel Kamal', courseStartDate: '2026-09-01', courseEndDate: '2026-11-01',
  extraItems: [{ type: 'certificate', certType: 'institute', amount: '100', label: 'شهادة المعهد' }],
};

test('a certificate added as a row carries the course chosen above, the name and the two dates', { skip }, () => {
  const [entry] = lib.extraPaymentEntries(draft, { courses: [], bundles: [], staff: null, noteParts: [] });
  assert.equal(entry.paymentType, 'certificate');
  assert.equal(entry.certType, 'institute');
  assert.equal(entry.courseId, 'c-7');
  assert.equal(entry.nameEn, 'Mona Adel Kamal');
  assert.equal(entry.courseStartDate, '2026-09-01');
  assert.equal(entry.courseEndDate, '2026-11-01');
  const [onTrack] = lib.extraPaymentEntries({ ...draft, courseId: 'bundle:b-1' }, { courses: [], bundles: [], staff: null, noteParts: [] });
  assert.equal(onTrack.bundleId, 'b-1');
  assert.equal(onTrack.courseId, undefined);
});

test('the main certificate payment sends the dates on every save path', () => {
  const lists = read('admin/pages/dashboard/dashboardPaymentHandlers.ts');
  assert.match(lists, /subPayDraft\.paymentType === 'certificate' \? certificateRequestFields\(subPayDraft\)/);
  assert.match(lists, /leadPayDraft\.paymentType === 'certificate' \? \{ certType: leadPayDraft\.certType \|\| undefined, \.\.\.certificateRequestFields\(leadPayDraft\) \}/);
  assert.equal((lists.match(/certType: (i|item)\.certType, \.\.\.extraCertificateFields\(/g) || []).length, 2);
  const file = read('admin/pages/unified-client/useUnifiedClientPayments.ts');
  assert.match(file, /draft\.paymentType === 'certificate' \? certificateRequestFields\(draft\)/);
  // the note names the type in words, not its code («institute»)
  assert.match(file, /draft\.certType \? certificateTypeWords\(draft\.certType\) : undefined/);
});

test('the dialog asks for the name and dates for an added certificate too', () => {
  const model = read('admin/components/payment-modal/usePaymentModalModel.tsx');
  assert.match(model, /const extraCertificate = d\.paymentType !== 'certificate' && hasExtraCertificate\(d\)/);
  assert.match(read('admin/components/payment-modal/PaymentExtrasSection.tsx'), /\{extraCertificate && <CertificateDetailsFields m=\{m\} \/>\}/);
});

test('a new client booked with a certificate sends its type, course, name and dates, and so does an added certificate row', () => {
  const create = read('admin/lib/createClientWithPayment.ts');
  assert.match(create, /paymentType === 'certificate' \? \{ certType: draft\.certType \|\| undefined, \.\.\.extraCertificateFields\(draft\) \}/);
  assert.match(create, /extra\.type === 'certificate' && extra\.certType \? \{ certType: extra\.certType, \.\.\.extraCertificateFields\(draft\) \}/);
});
