'use strict';
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { followUpDayFromBody } = require('../lib/leadFollowUps');

test('a real day is kept, with or without a time part', () => {
  assert.deepEqual(followUpDayFromBody('2026-11-20'), { day: '2026-11-20' });
  assert.deepEqual(followUpDayFromBody('2026-11-21T10:00:00.000Z'), { day: '2026-11-21' });
  assert.deepEqual(followUpDayFromBody('2028-02-29'), { day: '2028-02-29' });
});
test('empty or free text clears the column as before (a whole-row save carries the text an old lead was stored with)', () => {
  for (const v of ['', null, undefined, '  ', 'بعد العيد', '20261120']) assert.deepEqual(followUpDayFromBody(v), { day: null });
});
test('a date-shaped value that is no day is refused (31-02 reached the column and answered 500)', () => {
  for (const v of ['2026-02-31', '2026-13-01', '2027-02-29', '2026-00-10', '2026-02-31T10:00:00Z']) assert.deepEqual(followUpDayFromBody(v), { invalid: true }, v);
});
