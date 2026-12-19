'use strict';

// Live test, 17 Dec 2026: «حوّل لقسم» and «حوّل لموظف» in the conversations list moved a chat on the first pick, and a few deletes, a discount's
// on/off and a FAQ's publish acted on one tap. Each now asks first with the shared confirm dialog.

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('the conversations list asks before moving a chat to another department or person', () => {
  const list = read('admin/pages/dashboard/tabs/inbox/ConversationsSection.tsx');
  for (const name of ['forwardTo', 'moveTo']) {
    const body = list.slice(list.indexOf(`const ${name} = async`), list.indexOf('};', list.indexOf(`const ${name} = async`)));
    assert.match(body, /if \(!await confirmDialog\(/, name);
    assert.ok(body.indexOf('confirmDialog') < body.indexOf('act(row'), `${name} asks before it acts`);
  }
});

test('deleting a sales offer, switching a discount or a coupon, and publishing a FAQ ask first', () => {
  const offers = read('admin/pages/dashboard/tabs/leads/SalesOffersPanel.tsx');
  const remove = offers.slice(offers.indexOf('const remove = async'), offers.indexOf('const remove = async') + 400);
  assert.match(remove, /confirmDialog\(/);
  const discounts = read('admin/pages/dashboard/tabs/courses/DiscountsView.tsx');
  assert.match(discounts, /confirmDialog\(\{ message: d\.active \? 'توقف الخصم ده/);
  assert.match(discounts, /confirmDialog\(\{ message: pc\.active \? `توقف الكوبون/);
  assert.match(read('admin/pages/dashboard/tabs/FaqManagerTab.tsx'), /const togglePublish = async \(f: Faq\) => \{\n[^\n]*\n\s*if \(!await confirmDialog\(/);
});
