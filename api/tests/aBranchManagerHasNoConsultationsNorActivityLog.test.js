'use strict';

// 26 Nov 2026, the owner: the consultations are online only, and the activity log (سجل النشاط) is not a branch manager's. Off for the Dokki and Tagamoa managers
// whatever an old saved grid says — the server refuses, the menu drops the screens, the permission grid draws the boxes locked.

const test = require('node:test');
const assert = require('node:assert/strict');
const server = require('../constants/permissions');

const KEYS = ['view_consultations', 'manage_consultations', 'view_activity'];

test('a branch manager holds neither, by default or from a ticked grid', () => {
  for (const role of ['DAQQI_MANAGER', 'TAGAMOA_MANAGER']) {
    for (const key of KEYS) {
      assert.equal(server.hasPermission({ role }, key), false, `${role} default ${key}`);
      assert.equal(server.hasPermission({ role, permissions_json: JSON.stringify(KEYS) }, key), false, `${role} grid ${key}`);
    }
    assert.equal(server.hasPermission({ role }, 'manage_daqqi'), true);
  }
});

test('the online manager keeps the consultations', () => {
  assert.equal(server.hasPermission({ role: 'ONLINE_MANAGER' }, 'view_consultations'), true);
});
