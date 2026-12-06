'use strict';
/**
 * 6 Dec 2026, R6: a lecturer's public profile is tied to the one employee of the same name (titles and spelling ignored, a lecturer's job first); two
 * candidates or none are listed and never guessed, and an employee already tied is not tied twice.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { plan } = require('../tools/link-lecturers-to-staff.cjs');

test('the sure ones are tied, the doubtful ones listed', () => {
  const staff = [
    { id: 's1', name: 'أحمد علي', role: 'INSTRUCTOR', is_active: 1 },
    { id: 's2', name: 'احمد علي', role: 'SALES', is_active: 1 },
    { id: 's3', name: 'سارة محمود', role: 'SALES', is_active: 1 },
    { id: 's4', name: 'منى حسن', role: 'CONSULTANT', is_active: 1 },
    { id: 's5', name: 'منى حسن', role: 'EXPERT', is_active: 1 },
    { id: 's6', name: 'خالد', role: 'INSTRUCTOR', is_active: 1 },
    { id: 's7', name: 'هبة', role: 'TRAINER', is_active: 1 },
  ];
  const profiles = [
    { id: 'p1', name: 'د/ أحمد علي', staff_id: null },
    { id: 'p2', name: 'سارة محمود', staff_id: null },
    { id: 'p3', name: 'منى حسن', staff_id: null },
    { id: 'p4', name: 'يوسف', staff_id: null },
    { id: 'p5', name: 'خالد', staff_id: 's6' },
  ];
  const result = plan(profiles, staff);
  assert.deepEqual(result.sure.map(row => [row.profile.id, row.staff.id]), [['p1', 's1'], ['p2', 's3']], 'the lecturer of the name wins over a salesperson of it');
  assert.deepEqual(result.twins.map(row => row.profile.id), ['p3']);
  assert.deepEqual(result.none.map(row => row.id), ['p4']);
  assert.deepEqual(result.withoutProfile.map(row => row.id), ['s4', 's5', 's7']);
});
