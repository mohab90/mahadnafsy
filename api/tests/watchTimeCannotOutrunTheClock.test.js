'use strict';
// 25 Nov 2026 (comparison report, F14): every save was allowed half a minute of slack on top of the time that passed, so a caller saving every second was credited
// about 32 seconds for each. The credit cannot outrun about two seconds of video per second that passed.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { allowedWatchSeconds, FIRST_SAVE_SECONDS } = require('../lib/learningProgress');

test('a first save is credited a minute and a half', () => assert.equal(allowedWatchSeconds(null), FIRST_SAVE_SECONDS));

test('a save from before the clock was kept stands and the next is measured', () => assert.equal(allowedWatchSeconds({ watch_seconds: 50, since: null }), Infinity));

test('the usual save, 15 seconds on at 2x speed, is credited in full', () => {
  assert.ok(allowedWatchSeconds({ watch_seconds: 100, since: 15 }) >= 130);
});

test('saving every second adds about two seconds a second, not thirty-two', () => {
  let credited = 90;
  for (let second = 0; second < 60; second += 1) credited = allowedWatchSeconds({ watch_seconds: credited, since: 1 });
  assert.ok(credited - 90 <= 60 * 3, `60 saves a second apart credited ${credited - 90}s`);
});

test('a long gap gets the old half-minute at most', () => {
  assert.equal(allowedWatchSeconds({ watch_seconds: 0, since: 600 }), 1200 + 30);
});
