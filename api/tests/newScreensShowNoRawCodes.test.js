'use strict';
/**
 * The owner's main complaint (16 Nov 2026): a code on a screen where a name belongs. The new screens (the management page, the accounts summary, the boxes, the statement)
 * read every enum, code and id through a map; this walks the known codes and fails on one that comes out as a code — a payment method, a lead source, a payroll status,
 * a screen key, an expense category.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { boxesSource } = require('./_adminSplitSource');
const fs = require('node:fs');
const path = require('node:path');
const { leadSourceLabel, NAMES } = require('../lib/leadSourceLabels');
const { canonicalChannel } = require('../lib/paymentChannels');
const { expenseCategoryLabel, DEFAULT_EXPENSE_CATEGORIES } = require('../lib/expenseCategories');

const ROOT = path.join(__dirname, '..', '..');
const isCode = text => /^[A-Za-z0-9_\- .]+$/.test(String(text)) && !/\s/.test(String(text).trim()) || /^[0-9]{6,}$/.test(String(text));

test('every lead source code reads as an Arabic name', () => {
  for (const code of [...Object.keys(NAMES), 'website', 'manual', 'contact_form', 'whatsapp_inbound', 'referral', 'ci-burst-smoke', 'solo', 'Facebook', 'google ads']) {
    assert.match(leadSourceLabel(code), /[\u0600-\u06FF]/, code);
  }
});

test('every payment method code reads as a channel in Arabic, the one with no method as «غير محدد»', () => {
  for (const code of ['TRANSFER', 'CASH', 'CARD', 'WALLET', 'online_paymob', 'bank_transfer', 'instapay', 'vodafone_cash', 'cash', 'transfer', null, '']) {
    assert.match(canonicalChannel(code), /[\u0600-\u06FF]/, String(code));
  }
});

test('every expense category code, built-in or made in settings, reads as a name', () => {
  const custom = [{ code: '1793115752361', label: 'تدريب المحاضرين' }];
  for (const code of ['SALARIES', 'MARKETING', 'RENT', 'SOFTWARE', 'EQUIPMENT', 'UTILITIES', 'MAINTENANCE', 'TRAVEL', 'SUPPLIES', 'OTHER', '1793115752361', 'GONE']) {
    assert.ok(!isCode(expenseCategoryLabel(code, custom)), code);
  }
  assert.ok(DEFAULT_EXPENSE_CATEGORIES.every(item => /[\u0600-\u06FF]/.test(item.label)));
});

test('the new screens map their statuses, screens, currencies and boxes in the source', () => {
  const read = file => fs.readFileSync(path.join(ROOT, file), 'utf8');
  const hub = read('admin/pages/dashboard/tabs/ManagementHubTab.tsx');
  for (const status of ['DRAFT', 'CALCULATED', 'APPROVED', 'PAID', 'CANCELLED']) assert.ok(hub.includes(status + ':'), 'payroll status ' + status);
  assert.match(hub, /screenLabel\(person\.screen\)/, 'the screen the employee is on is shown by its menu label');
  assert.match(hub, /DASHBOARD_MENU_GROUPS/, 'the labels are the menu\'s own');
  const boxes = boxesSource();
  assert.match(boxes, /SAR: 'ر\.س', USD: '\$'/, 'currencies');
  assert.match(boxes, /box\.review/, 'the no-method money is a review row');
});
