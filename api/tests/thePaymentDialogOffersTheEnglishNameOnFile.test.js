'use strict';
// QA item 9: the payment dialog filled the client's Arabic name from the file, never the English one, so every new certificate asked for an English name
// the client's file already had («بضيف اسم العميل بالإنجليزي … وبيطلب الاسم تاني»). The names on file are offered to a draft that has none.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { renderAdmin } = require('./_renderAdmin');

const drawn = renderAdmin('admin/components/payment-modal/paymentDraft.ts');
const skip = !drawn && "the admin's dependencies are not installed";
const blank = { name: '', nameAr: '', nameEn: '' };

test("an existing client's English name on file is offered with the Arabic one", { skip }, () => {
  const { namesOnFile } = drawn.module;
  assert.deepEqual(namesOnFile(blank, { mode: 'subscriber', name: 'منى أحمد علي', nameEn: 'Mona  Ahmed Ali' }), { nameAr: 'منى أحمد علي', nameEn: 'Mona Ahmed Ali' });
});

test('what the desk has typed is kept, and a name the checks would refuse is not offered', { skip }, () => {
  const { namesOnFile } = drawn.module;
  assert.deepEqual(namesOnFile({ ...blank, nameEn: 'Mona Hassan' }, { mode: 'subscriber', name: 'منى أحمد علي', nameEn: 'Mona Ahmed Ali' }), { nameAr: 'منى أحمد علي' });
  assert.deepEqual(namesOnFile(blank, { mode: 'subscriber', name: 'منى أحمد علي', nameEn: 'منى' }), { nameAr: 'منى أحمد علي' });
  assert.deepEqual(namesOnFile(blank, { mode: 'subscriber', name: 'منى أحمد علي', nameEn: null }), { nameAr: 'منى أحمد علي' });
});

test('a person the dialog creates has no file to offer an English name from', { skip }, () => {
  const { namesOnFile } = drawn.module;
  assert.deepEqual(namesOnFile({ ...blank, name: 'منى أحمد علي' }, { mode: 'new', name: '', nameEn: 'Someone Else' }), { nameAr: 'منى أحمد علي' });
});

test("every screen that opens the dialog for an existing client hands it the client's English name", () => {
  const read = file => fs.readFileSync(path.join(__dirname, '..', '..', 'admin', file), 'utf8');
  assert.match(read('pages/dashboard/DashboardPaymentOverlays.tsx'), /nameEn: subscriber\.nameEn/);
  assert.match(read('pages/dashboard/tabs/DaqqiScheduleTab.tsx'), /nameEn: paySubject\?\.nameEn/);
  assert.match(read('pages/unified-client/UnifiedClientSubscriberPaymentsPanel.tsx'), /nameEn: subscriber\.nameEn/);
  assert.match(read('components/payment-modal/usePaymentModalModel.tsx'), /namesOnFile\(d, \{ mode, name: subject\.name, nameEn: subject\.nameEn \}\)/);
});
