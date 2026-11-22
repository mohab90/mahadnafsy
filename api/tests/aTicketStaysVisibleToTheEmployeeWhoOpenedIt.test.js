'use strict';
/**
 * 16 Nov 2026 full test: customer service opened a ticket of the kind «استرداد»; it went to the accounts and vanished from the list of the employee who opened it. A ticket stays
 * in its opener's list and stays theirs to read and answer, wherever it is routed (routes/support.js ticketScope / canAccessTicket).
 */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-only-ticket-opener-secret-0123456789-abcdefghijklmnop';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const support = require('../routes/support');

const service = { staffRecord: { id: 'cs-1', role: 'support' } };
const refundTicket = { department: 'accounting', assigned_to: 'acc-1', category: 'refund', escalated_at: null };

test('the employee who opened a ticket may still read it after it went to another department', () => {
  assert.equal(support.canAccessTicket(service, refundTicket), false, 'a colleague of customer service does not see accounts\' tickets');
  assert.equal(support.canAccessTicket(service, { ...refundTicket, created_by_id: 'cs-1' }), true);
  assert.equal(support.canAccessTicket(service, { ...refundTicket, created_by_id: 'cs-2' }), false, 'another opener\'s ticket stays out');
});

test('the list scope carries the opener', () => {
  const scope = support.ticketScope(service);
  assert.match(scope.sql, /created_by_id/);
  assert.ok(scope.params.includes('cs-1'));
});

test('every guarded read carries created_by_id with the other columns the guard needs', () => {
  const source = fs.readFileSync(path.join(__dirname, '../routes/support.js'), 'utf8');
  const reads = [...source.matchAll(/SELECT ([^`'"]*?) FROM support_tickets WHERE id=\? AND tenant_id=\?[^`'"]*FOR UPDATE/g)];
  const guarded = reads.filter(match => {
    const after = source.slice(match.index, match.index + 900);
    const next = after.search(/router\.(get|post|put|patch|delete)\(/);
    return /canReachTicket\(|canAccessTicket\(/.test(next === -1 ? after : after.slice(0, next));
  });
  assert.ok(guarded.length >= 7);
  for (const read of guarded) assert.ok(read[1].split(',').map(column => column.trim()).includes('created_by_id'), `created_by_id missing from: SELECT ${read[1]}`);
});
