'use strict';
// 25 Nov 2026 (comparison report, F13): a mail held back by the category switch answered { suppressed: true }, which the outbox read as delivered — marked «sent»
// and counted in its campaign though nothing left. The queue's email sender reports it as the refusal it is, and the outbox ends such a row at the first attempt.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { outboxResultOf } = require('../lib/emailDelivery');

test('a held-back mail is reported as a refusal the outbox recognises as permanent', () => {
  const result = outboxResultOf({ suppressed: true, category: 'marketing' });
  assert.equal(result.ok, false);
  assert.match(result.reason, /category_disabled/);
  assert.match(result.reason, /marketing/);
  const outboxSource = fs.readFileSync(path.join(__dirname, '..', 'lib', 'outbox.js'), 'utf8');
  const permanent = new RegExp(outboxSource.match(/const PERMANENT_REFUSAL = \/(.+)\/;/)[1]);
  assert.match(result.reason, permanent);
});

test('a mail that went, and one with no answer, pass through untouched', () => {
  const sent = { messageId: 'm1', accepted: ['a@b.test'] };
  assert.equal(outboxResultOf(sent), sent);
  assert.equal(outboxResultOf(undefined), undefined);
});

test('the queue sends mail through it', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', 'lib', 'backgroundScheduler.js'), 'utf8');
  assert.ok(source.includes('outboxResultOf(await email.sendEmail('));
});
