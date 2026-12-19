'use strict';

// Live test, 18 Dec 2026: «آخر النشاطات» on the staff home showed raw codes (not_interested, no_answer_wa) — its own short label list knew seven
// statuses. Every status now has its Arabic in shared/leadStatuses.ts, and an unknown code reads «حالة أخرى», never the code.

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');
const { renderAdmin } = require('./_renderAdmin');
const statuses = require('../lib/leadStatuses');

const shared = renderAdmin('shared/leadStatuses.ts');
test('every status the API knows has an Arabic label, and no code is ever shown raw', { skip: !shared && 'admin dependencies are not installed' }, () => {
  const { LEAD_STATUS_LABEL_AR, leadStatusLabel } = shared.module;
  for (const status of statuses.LEAD_STATUSES) {
    assert.ok(LEAD_STATUS_LABEL_AR[status], status);
    assert.doesNotMatch(leadStatusLabel(status), /[a-z_]/, status);
  }
  assert.equal(leadStatusLabel('not_interested'), 'مش مهتم');
  assert.equal(leadStatusLabel('NO_ANSWER_WA'), 'لا يرد وبعتله واتس');
  assert.equal(leadStatusLabel('some_new_code'), 'حالة أخرى');
  assert.equal(leadStatusLabel(null), '—');
});

test('the staff home and the lead lists fall back to the label, not the code', () => {
  const home = read('admin/pages/dashboard/tabs/StaffHomeTab.tsx');
  assert.match(home, /\{leadStatusLabel\(lead\.status\)\}/);
  assert.doesNotMatch(home, /STATUS_LABEL\[lead\.status/);
  for (const file of ['admin/pages/dashboard/tabs/LeadTable.tsx', 'admin/pages/dashboard/tabs/leads/LeadMobileCards.tsx', 'admin/pages/dashboard/tabs/leads/LeadFollowUpsPage.tsx',
    'admin/pages/dashboard/tabs/leads/LeadPerformanceOverview.tsx', 'admin/pages/unified-client/UnifiedClientHeroHeader.tsx', 'admin/components/WhatsAppContextCard.tsx']) {
    assert.match(read(file), /\|\| leadStatusLabel\((lead|row)\.status\)/, file);
  }
});

test('the API holds the same Arabic, and the system search shows it under a lead', () => {
  const shared = read('shared/leadStatuses.ts');
  const block = shared.slice(shared.indexOf('export const LEAD_STATUS_LABEL_AR'), shared.indexOf('};', shared.indexOf('export const LEAD_STATUS_LABEL_AR')));
  const pairs = Object.fromEntries([...block.matchAll(/([a-z_]+): '([^']+)'/g)].map(m => [m[1], m[2]]));
  assert.deepEqual(pairs, { ...statuses.LEAD_STATUS_LABEL_AR });
  assert.equal(statuses.leadStatusLabel('postpone_month'), 'هيأجل أكثر من شهر');
  assert.equal(statuses.leadStatusLabel('xyz'), 'حالة أخرى');
  assert.match(read('api/lib/systemSearch.js'), /row\.status && leadStatusLabel\(row\.status\)/);
});

test('the system search dialog is drawn on <body>, out of the sticky blurred header that boxed it in', () => {
  const search = read('admin/pages/dashboard/GlobalSearch.tsx');
  assert.match(search, /createPortal\(\s*<Modal open=\{open\}/);
  assert.match(search, /<\/Modal>, document\.body\)\}/);
});
