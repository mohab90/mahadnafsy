'use strict';
/** QA 53: a visitor who sent «استفسر الآن» and then asks the assistant for a person gets the request added to that enquiry, and no lead. Real MariaDB. */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-assistant-enquiry-it';
let pool;

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await require('./support/http').ensureTenant(pool, T);
  await pool.query(
    `INSERT INTO support_tickets (id, tenant_id, ticket_code, subject, body, subscriber_name, status, priority, category, department, channel, source_type, created_at, updated_at)
     VALUES ('tk-ae', ?, 'TK-AE-1', 'استفسار', 'عندي مشكلة في الحساب\nرقم الموبايل: 01066699881', 'سلمى', 'open', 'medium', 'technical', 'support', 'website', 'public_enquiry', NOW(), NOW())`, [T]);
});
after(async () => { if (ENABLED) await pool.end().catch(() => {}); });

test('the hand-off goes on the enquiry as the visitor\'s message; no lead is filed', { skip }, async () => {
  const { buildCustomerTools } = require('../../lib/customerAiTools');
  const built = buildCustomerTools({ tenantId: T, visitor: { ticketId: 'tk-ae', name: 'سلمى', phone: '01066699881' } }, { db: pool });
  const result = await built.runTool('contact_human', { topic: 'support', summary: 'عايزة أكلم حد بخصوص الدفع' });
  assert.equal(result.done, true);
  assert.equal(result.kind, 'enquiry');
  const [replies] = await pool.query("SELECT author_type, body FROM ticket_replies WHERE tenant_id=? AND ticket_id='tk-ae'", [T]);
  assert.equal(replies.length, 1);
  assert.match(replies[0].body, /عايزة أكلم حد بخصوص الدفع/);
  const [[{ n }]] = await pool.query('SELECT COUNT(*) AS n FROM leads WHERE tenant_id=?', [T]);
  assert.equal(Number(n), 0);
});
