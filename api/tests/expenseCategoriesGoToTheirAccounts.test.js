'use strict';
// 9 Dec 2026, «أخرى 371K تتصنف»: every category made in settings went to 5900 «مصروفات أخرى». Now a built-in code keeps its account, and OTHER and a
// settings-made category are placed by their name. The names below are the institute's own list on the live site.
const test = require('node:test');
const assert = require('node:assert/strict');
const { expenseAccountKey, normaliseCategories } = require('../lib/expenseCategories');
const { _expenseAccountCode } = require('../lib/finance');

const live = normaliseCategories([
  { key: 'salaries', label: 'رواتب محاضرين' }, { key: 'maintenance', label: 'صيانة الكهرباء' }, { key: 'other', label: 'رواتب موظفين ' },
  { key: '1', label: 'الكهرباء' }, { key: '2', label: 'فاتورة الانترنت' }, { key: '3', label: 'كارت شحن فودافون' }, { key: '4', label: 'شراء ادوات كهربائية' },
  { key: '5', label: 'شهادات البورد' }, { key: '6', label: 'مشتريات بوفيه - قهوة' }, { key: '7', label: 'عمولة السحب الفلوس' }, { key: '8', label: 'شحن دولي' },
  { key: '9', label: 'مكافات او تارجيت اضافى' }, { key: '10', label: 'اعلانات للداتا' }, { key: '11', label: 'مطبوعات' }, { key: '12', label: 'اخري' },
  { key: '13', label: 'صيانة السباكة' }, { key: '14', label: 'عيدية' }, { key: '15', label: 'تأمينات' },
]);
const accountOf = key => _expenseAccountCode(key, live)[0];

test('a built-in code keeps its account, whatever its label says', () => {
  assert.equal(accountOf('SALARIES'), '5100');
  assert.equal(accountOf('MAINTENANCE'), '5700', '«صيانة الكهرباء» is maintenance, not a utility bill');
});

test('OTHER and the settings-made categories are placed by their name', () => {
  assert.equal(accountOf('OTHER'), '5100', 'the institute renamed «أخرى» «رواتب موظفين»');
  assert.deepEqual(['1', '2', '3'].map(accountOf), ['5300', '5300', '5300']);
  assert.equal(accountOf('4'), '5600', 'buying electrical tools is equipment');
  assert.equal(accountOf('5'), '5450');
  assert.equal(accountOf('6'), '5850');
  assert.equal(accountOf('7'), '5870');
  assert.equal(accountOf('8'), '5800');
  assert.deepEqual(['9', '14', '15'].map(accountOf), ['5100', '5100', '5100']);
  assert.equal(accountOf('10'), '5500');
  assert.equal(accountOf('11'), '5650');
  assert.equal(accountOf('13'), '5700');
  assert.equal(accountOf('12'), '5900', 'one the institute calls «other» is still other');
});

test('with no list, or a code nobody knows, it is other — as before', () => {
  assert.equal(_expenseAccountCode('1779024759818')[0], '5900');
  assert.equal(expenseAccountKey('RENT'), 'RENT');
  assert.equal(expenseAccountKey(null), 'OTHER');
});
