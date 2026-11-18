'use strict';
/**
 * «مين فاتح السيستم دلوقتي»: the thresholds (online < 2 min, idle < 15 min) and who holds view_presence — the wildcard roles and nobody else, until the owner ticks it for a person.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { statusOf, ONLINE_MS, IDLE_MS } = require('../lib/staffPresence');
const { hasPermission, ROLES, PERMISSIONS } = require('../constants/permissions');


test('online under two minutes, idle under fifteen, offline after; nobody seen is offline', () => {
  const now = Date.now();
  assert.equal(statusOf(now - (ONLINE_MS - 1000), now), 'online');
  assert.equal(statusOf(now - ONLINE_MS, now), 'idle');
  assert.equal(statusOf(now - (IDLE_MS - 1000), now), 'idle');
  assert.equal(statusOf(now - IDLE_MS, now), 'offline');
  assert.equal(statusOf(undefined, now), 'offline');
  assert.equal(statusOf(null, now), 'offline');
});

test('view_presence is the owner\'s and the managers\' — no other role has it by default, a ticked grid gives it to one person', () => {
  assert.ok(PERMISSIONS.VIEW_PRESENCE);
  for (const role of ['admin', 'manager']) assert.equal(hasPermission({ role, tenant_id: 't' }, 'view_presence'), true, role);
  for (const role of Object.values(ROLES).filter(r => !['admin', 'manager'].includes(r))) {
    assert.equal(hasPermission({ role, tenant_id: 't' }, 'view_presence'), false, role);
  }
  assert.equal(hasPermission({ role: 'sales', tenant_id: 't', permissions_json: JSON.stringify(['view_presence']) }, 'view_presence'), true);
});
