'use strict';

// Logic sweep #19, 26 Nov 2026: when the server leaves the analytics summary's money out (an account that may not read the institute's takings), the screen drew
// «الإيراد 0 ج.م», «متوسط قيمة الطلب 0 ج.م» and an empty six-month chart — saying the institute earned nothing. It says «مش متاح» and leaves the chart out.

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('withheld money reads «مش متاح», not zero', () => {
  const screen = read('admin/pages/dashboard/tabs/AnalyticsTab.tsx');
  assert.match(screen, /const moneyWithheld = !!summary && orderFigures === null;/);
  assert.match(screen, /value: egpOrWithheld\(totalRevEGP\)/);
  assert.match(screen, /value: egpOrWithheld\(avgOrderAmt\)/);
  assert.match(screen, /\{show\('sales'\) && !moneyWithheld && \(/);
});
