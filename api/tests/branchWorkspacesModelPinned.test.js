'use strict';
/**
 * «مساحات الفروع» (BranchWorkspacesTab.tsx): a list that failed to load came back as an empty list, and pressing save wrote that emptiness over the real branches. The tab
 * now holds whether the list loaded and refuses to save when it did not; its rules are a model (tabs/branch-workspaces/branchWorkspaceModel.ts).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');

const m = bundle('admin/pages/dashboard/tabs/branch-workspaces/branchWorkspaceModel.ts');
const skip = !m && 'admin dependencies are not installed here';

test('a list that did not load is no list and is never saved; one that did needs a change to be saved', { skip }, () => {
  assert.equal(m.readBranches(null), null);
  assert.equal(m.readBranches({ error: 'x' }), null);
  assert.equal(m.readBranches('oops'), null);
  assert.deepEqual(m.readBranches([]), [], 'an empty list the server really sent is a list');
  assert.equal(m.canSave(false, true), false, 'failed to load: no save, however much was typed');
  assert.equal(m.canSave(true, false), false);
  assert.equal(m.canSave(true, true), true);
  const [b] = m.readBranches([{ key: 'A', slug: 'a', modules: null }]);
  assert.deepEqual([b.modules, b.tabs], [[], []], 'a branch with no lists is given empty ones, not a crash on the first tick');
});

test('a new branch is keyed by the moment, with a slug made of it and the three basics on', { skip }, () => {
  const b = m.newBranch(1763000000000);
  assert.equal(b.key, 'BRANCH_1763000000000');
  assert.equal(b.slug, 'branch-1763000000000');
  assert.deepEqual([b.type, b.currency, b.timezone, b.is_active], ['physical', 'EGP', 'Africa/Cairo', true]);
  assert.deepEqual(b.modules, ['clients', 'leads', 'payments']);
  assert.notEqual(m.newBranch(1).key, m.newBranch(2).key);
});

test('typed keys, slugs and currencies are normalised and a tick adds once and removes whole', { skip }, () => {
  assert.equal(m.normaliseKey('new branch 2'), 'NEW_BRANCH_2');
  assert.equal(m.normaliseSlug('New Branch'), 'new-branch');
  assert.equal(m.normaliseCurrency('sar'), 'SAR');
  assert.deepEqual(m.toggled(['a'], 'b', true), ['a', 'b']);
  assert.deepEqual(m.toggled(['a', 'b'], 'b', true), ['a', 'b'], 'ticked twice is still once');
  assert.deepEqual(m.toggled(['a', 'b'], 'a', false), ['b']);
  assert.deepEqual(m.toggled([], 'a', false), []);
});

test('two branches may not share a key or an address, and none may be empty', { skip }, () => {
  const b = (key, slug) => ({ ...m.newBranch(1), key, slug });
  assert.deepEqual(m.problems([b('A', 'a'), b('B', 'b')]), []);
  assert.deepEqual(m.problems([b('A', 'a'), b('A', 'b')]), ['المعرّف مكرر: A']);
  assert.deepEqual(m.problems([b('A', 'x'), b('B', 'x')]), ['الرابط المختصر مكرر: x']);
  assert.deepEqual(m.problems([b('', 'a')]), ['المعرّف فاضي']);
  assert.deepEqual(m.problems([]), []);
});

test('the words: a function or page the menu has no word for is shown as its key, never blank or inherited', { skip }, () => {
  assert.equal(m.moduleLabel('payments'), 'المدفوعات');
  assert.equal(m.moduleLabel('new_module'), 'new_module');
  assert.equal(m.moduleLabel('constructor'), 'constructor');
  assert.equal(m.tabLabel('hr'), 'الموارد البشرية');
  assert.equal(m.tabLabel('weird'), 'weird');
  assert.ok(m.TAB_OPTIONS.every(tab => m.TAB_LABEL[tab]), 'every page offered has a word');
  assert.ok(m.MODULES.every(mod => m.MODULE_LABEL[mod]), 'every function offered has a word');
});

// 6 Dec 2026 (U13): the screen showed the two workspaces it was born with while الإعدادات ← الفروع has five.
test('every branch of the branches table is on the workspaces screen, once, the stopped one off', { skip }, () => {
  const saved = [{ key: 'daqqi', slug: 'daqqi', label: 'فرع الدقي', type: 'physical', is_active: true, timezone: 'Africa/Cairo', currency: 'EGP', modules: [], tabs: [] }];
  const rows = [
    { branch_key: 'DAQQI', label: 'الدقي', branch_type: 'physical', is_active: 1 },
    { branch_key: 'ONLINE_EGYPT', slug: 'online-egypt', label: 'أونلاين مصر', branch_type: 'online', is_active: 1 },
    { branch_key: 'TAGAMOA', label: 'التجمع', branch_type: 'physical', is_active: 1 },
    { branch_key: 'TANTA_OFFICE', label: 'مكتب', is_active: 1, internal_only: 1 },
  ];
  const list = m.withMissingBranches(saved, rows);
  assert.deepEqual(list.map(b => b.key), ['daqqi', 'ONLINE_EGYPT', 'TAGAMOA'], 'Dokki is not added twice; the office is not a branch');
  assert.equal(list[0], saved[0], 'a saved workspace is kept as it was');
  assert.equal(list.find(b => b.key === 'TAGAMOA').is_active, false);
  assert.equal(list.find(b => b.key === 'ONLINE_EGYPT').type, 'online');
  assert.equal(m.withMissingBranches(saved, null), saved, 'a branches list that failed changes nothing');
});
