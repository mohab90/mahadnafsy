'use strict';

// «لوحة المهام» (29 Nov 2026): a filter by department beside the employee, the quick views «مهامي / المتأخرة / النهارده» with their counts, and a search. The logic
// is admin/pages/dashboard/tabs/tasks-board/tasksBoardModel.ts, called here as the browser runs it. An ordinary employee is given only their own tasks by the server
// (tests/integration/staffTasksAreTheirOwn.integration.test.js) and the screen offers them neither the employee nor the department filter.

const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle, read } = require('./support/repo');

const model = bundle('admin/pages/dashboard/tabs/tasks-board/tasksBoardModel.ts');
const skip = model ? false : 'admin dependencies (esbuild) not installed';

const TODAY = '2026-11-29';
const members = [
  { id: 'a', role: 'sales' },
  { id: 'b', role: 'daqqi_manager' },
  { id: 'c', role: 'support' },
  { id: 'd', role: 'sales', department: 'التسويق' },
  { id: 'e', role: 'reception_tagamoa' },
];
const task = (id, extra = {}) => ({ id, title: `مهمة ${id}`, column: 'todo', priority: 'medium', createdAt: '2026-11-01', ...extra });
const tasks = [
  task('t1', { assigneeId: 'a', dueDate: '2026-11-20' }),
  task('t2', { assigneeId: 'a', dueDate: TODAY, description: 'اتصال بعميل' }),
  task('t3', { assigneeId: 'b', dueDate: '2026-11-20', column: 'done' }),
  task('t4', { assigneeId: 'c', priority: 'urgent' }),
  task('t5', { assigneeId: 'd', dueDate: TODAY }),
  task('t6'),
];
const run = (patch = {}, myId = 'a') => model.applyTaskFilters(tasks, { ...model.NO_FILTERS, ...patch }, { today: TODAY, myId, members }).map(item => item.id);

test('a department narrows the board to the tasks of its people, the HR-named department first', { skip }, () => {
  assert.deepEqual(run({ department: 'المبيعات' }), ['t1', 't2']);
  assert.deepEqual(run({ department: 'الدقي' }), ['t3']);
  assert.deepEqual(run({ department: 'التسويق' }), ['t5'], 'the department HR named wins over the job\'s');
  assert.deepEqual(run({ department: 'خدمة العملاء' }), ['t4']);
  assert.deepEqual(run({ department: 'الدقي', assignee: 'a' }), [], 'both filters apply');
  assert.deepEqual(model.departmentOptions(members), ['المبيعات', 'الدقي', 'خدمة العملاء', 'التسويق'], 'the stopped Tagamoa branch is not offered');
});

test('the quick views are the viewer\'s own, the late ones and today\'s — a finished task is neither late nor due', { skip }, () => {
  assert.deepEqual(run({ quick: 'mine' }), ['t1', 't2']);
  assert.deepEqual(run({ quick: 'overdue' }), ['t1'], 't3 is late by date but done');
  assert.deepEqual(run({ quick: 'today' }), ['t2', 't5']);
  assert.deepEqual(model.quickCounts(tasks, { today: TODAY, myId: 'a' }), { all: 6, mine: 2, overdue: 1, today: 2 });
});

test('the search reads the title and the description, and the filters together are one rule', { skip }, () => {
  assert.deepEqual(run({ search: 'اتصال' }), ['t2']);
  assert.deepEqual(run({ search: ' T4 ' }), ['t4']);
  assert.deepEqual(run({ priority: 'urgent' }), ['t4']);
  assert.deepEqual(run({ quick: 'today', department: 'المبيعات' }), ['t2']);
  assert.deepEqual(run(), ['t1', 't2', 't3', 't4', 't5', 't6']);
});

test('the screen offers the employee and department filters only to whoever sees everyone\'s tasks', () => {
  const board = read('admin/pages/dashboard/tabs/TasksBoardTab.tsx');
  assert.ok(board.includes("const SEES_EVERYONE = ['admin', 'owner', 'manager'];"), 'the same three the server treats as managers');
  assert.ok(board.includes('{seesEveryone && (<>'), 'the department and employee selects');
  assert.ok(board.includes('aria-label="القسم"'));
  const server = read('api/routes/campaigns.js');
  assert.ok(server.includes("const taskManager = (req) => req.isSuperAdmin || ['ADMIN', 'OWNER', 'MANAGER'].includes("));
  assert.ok(server.includes('const mineOnly = askedForMine || !taskManager(req);'), 'the server\'s own scope, whatever the screen asks');
});
