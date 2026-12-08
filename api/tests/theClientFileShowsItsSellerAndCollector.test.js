'use strict';
/**
 * «لما باجي أعدل إنها باسم سيلز معين مش بيظهر، ومش بيظهر مين مسئول التحصيل» (owner, 8 Dec 2026). The save of a client or a lead went through, but the open
 * file kept the copy it had read, so the new seller did not show; and the file showed the seller and the collection officer only when the row carried their
 * names. A saved client or lead is announced, so the file and the lists read the server again; both rows are always on the file.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('a saved client or lead is announced, so the open file reads it again', () => {
  const core = read('admin/context/site-data-hooks/useCrmCoreState.ts');
  assert.match(core, /track\('update', 'subscriber', item\.name\);[\s\S]{0,400}announceCrmChanged\(\);\s*return true;/);
  assert.match(core, /trackRef\.current\('update', 'lead', item\.name\);[\s\S]{0,200}announceCrmChanged\(\);\s*return true;/);
  assert.match(read('admin/pages/ClientProfile.tsx'), /window\.addEventListener\(CRM_CHANGED_EVENT, onChanged\)/, 'the file listens and reads the server again');
});

test('the file always shows the seller and the collection officer, by name or by id, the lead\'s seller for a client with none', () => {
  const card = read('admin/pages/unified-client/UnifiedClientSidebarCards.tsx');
  assert.match(card, />🧑‍💼 السيلز<\/span>\{sellerName \?/);
  assert.match(card, />💼 مسئول التحصيل<\/span>\{collectorName \?/);
  assert.match(card, /staffName\(subscriber!\.assignedCsId\)/);
  assert.match(card, /linkedLead\?\.assignedSalesName/);
});
