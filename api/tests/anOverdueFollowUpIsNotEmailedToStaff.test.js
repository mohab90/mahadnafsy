'use strict';
// 14 Dec 2026, the owner: «لا وقف دا» — no follow-up reminder emails to staff, «إنما الإيميل محدش من الموظفين بيشوفه». The overdue-lead alert
// queued an email per late lead per day to the rep beside the WhatsApp; it now queues the WhatsApp alone (how that message should look is his
// decision, still open).
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function stub(relative, exportsValue) {
  const file = require.resolve(path.join(__dirname, '..', 'lib', relative));
  require.cache[file] = { id: file, filename: file, loaded: true, exports: exportsValue };
}

const queued = [];
stub('db', { pool: { query: async () => [[{
  tenant_id: 't1', id: 'lead-1', name: 'ليد', next_follow_up_date: '2026-12-01', assigned_sales_id: 'st-1',
  staff_name: 'سيلز', staff_email: 'rep@example.test', staff_phone: '01022000991',
}]] } });
stub('outbox', { enqueue: async (row) => { queued.push(row); return { queued: true }; } });

const { enqueueOverdueLeadAlerts } = require('../lib/crmSla');

test('an overdue follow-up is queued on WhatsApp only, with no email to the rep', async () => {
  await enqueueOverdueLeadAlerts();
  assert.deepEqual(queued.map(row => row.channel), ['whatsapp']);
});
