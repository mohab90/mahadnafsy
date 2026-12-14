'use strict';
// 14 Dec 2026, the owner chose one WhatsApp a day to each employee (lib/staffDailyWhatsApp.js, 11:20 Cairo) in place of a message per customer: the 08:00
// reminder sent one per lead due today and lib/crmSla.js one per late lead, dozens a day for one rep. Both are gone; the in-app notices stay.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('the 08:00 follow-up reminder queues no WhatsApp per lead, and the per-lead overdue alert is gone', () => {
  const shared = read('lib/adminShared.js');
  const body = shared.slice(shared.indexOf('async function runFollowUpReminders'), shared.indexOf('function scheduleFollowUpReminders'));
  assert.ok(!body.includes('queueReminderWhatsApp('), 'no WhatsApp per lead');
  assert.ok(body.includes('createNotification('), 'the dashboard notice stays');
  assert.ok(!fs.existsSync(path.join(__dirname, '..', 'lib', 'crmSla.js')));
  assert.ok(!read('lib/backgroundScheduler.js').includes('crmSla'));
});

test('the one message a day is scheduled at 11:20 Cairo, and the daily report email at 12:30', () => {
  const shared = read('lib/adminShared.js');
  assert.ok(shared.includes("dailyAtCairo(SEND_HOUR, 'staff-daily-whatsapp'") && shared.includes('SEND_MINUTE);'));
  assert.ok(shared.includes('scheduleStaffDailyWhatsApp();'), 'started with the other jobs');
  const { SEND_HOUR, SEND_MINUTE } = require('../lib/staffDailyWhatsApp');
  assert.deepEqual([SEND_HOUR, SEND_MINUTE], [11, 20]);
  assert.match(shared, /dailyAtCairo\(12, 'daily-report', sendDailyReport, 30\)/);
});
