'use strict';
/**
 * «واتسابي» (WhatsAppWebTab and whatsapp/web/): its chat query, its send body, its file limit, its template filling and its titles are pure rules
 * (waRules.ts, waTypes.ts, useReplyTemplates.ts), run here at their edges.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');

const D = 'admin/pages/dashboard/tabs/whatsapp/web/';
global.localStorage = global.localStorage || { getItem: () => null, setItem() {}, removeItem() {} };
const rules = bundle(`${D}waRules.ts`);
const types = bundle(`${D}waTypes.ts`);
const tpl = bundle(`${D}useReplyTemplates.ts`);
const skip = !rules && 'admin dependencies are not installed here';

test('the chat list asks only for what is set: a trimmed search and a question filter', { skip }, () => {
  assert.equal(rules.chatsQuery('', ''), '');
  assert.equal(rules.chatsQuery('   ', ''), '', 'spaces are no search');
  assert.equal(rules.chatsQuery(' منى ', ''), '?q=%D9%85%D9%86%D9%89');
  assert.equal(rules.chatsQuery('', 'awaiting'), '?filter=awaiting');
  assert.equal(rules.chatsQuery('x', 'hot'), '?q=x&filter=hot');
});

test('a send goes to the open chat or to the typed number, with the file as base64 when there is one; nothing to send is stopped', { skip }, () => {
  const file = { fileName: 'a.pdf', mimeType: 'application/pdf', base64: 'QUJD', size: 3 };
  assert.deepEqual(rules.sendBody({ jid: 'j1' }, null, 'مرحبا', null), { jid: 'j1', text: 'مرحبا' });
  assert.deepEqual(rules.sendBody(null, '2010', 'x', null), { phone: '2010', text: 'x' });
  assert.deepEqual(rules.sendBody({ jid: 'j1' }, null, '', file), { jid: 'j1', text: '', media: { fileName: 'a.pdf', mimeType: 'application/pdf', base64: 'QUJD' } }, 'the size is not sent');
  assert.equal(rules.nothingToSend('   ', null), true);
  assert.equal(rules.nothingToSend('', file), false, 'a file alone is a message');
  assert.equal(rules.nothingToSend('hi', null), false);
  // 7 MB since 26 Nov 2026 (api/lib/inboxMedia.js): a voice note, a short video or a phone photo fits.
  assert.equal(rules.fileTooBig(7 * 1024 * 1024), false, '7 MB exactly is allowed');
  assert.equal(rules.fileTooBig(7 * 1024 * 1024 + 1), true);
  assert.deepEqual(rules.sendBody({ jid: 'j1' }, null, '', { ...file, voice: true }).media.voice, true, 'a recorded voice note says so');
  assert.equal(rules.fileTooBig(0), false);
});

test('a template fills {name} with the first name and {me} with the rep, and a chat with no name leaves nothing behind', { skip }, () => {
  const { fillTemplate } = tpl;
  assert.equal(fillTemplate('أهلاً {name}، معاك {me}', { crmName: 'منى أحمد علي', name: 'x' }, 'سارة'), 'أهلاً منى، معاك سارة');
  assert.equal(fillTemplate('أهلاً {name}', { crmName: null, name: 'علي حسن' }, ''), 'أهلاً علي');
  assert.equal(fillTemplate('أهلاً {name}!', { crmName: null, name: null }, ''), 'أهلاً !');
  assert.equal(fillTemplate('أهلاً {name}', null, 'س'), 'أهلاً ');
  assert.equal(fillTemplate('{name} {name} {me} {me}', { crmName: 'أ ب', name: null }, 'م'), 'أ أ م م', 'every occurrence');
  assert.equal(fillTemplate('بدون متغيرات', null, ''), 'بدون متغيرات');
});

test('a chat is titled by its CRM name, then its own name, then its number, then «محادثة»; a time is a clock today and a date after', { skip }, () => {
  const { chatTitle, timeOf, FILTERS, INTEREST_LABEL } = types;
  assert.equal(chatTitle({ crmName: 'منى', name: 'x', phone: '1' }), 'منى');
  assert.equal(chatTitle({ crmName: null, name: 'علي', phone: '1' }), 'علي');
  assert.equal(chatTitle({ crmName: null, name: null, phone: '2010' }), '+2010');
  assert.equal(chatTitle({ crmName: null, name: null, phone: null }), 'محادثة');
  assert.equal(timeOf(null), '');
  const today = timeOf(new Date().toISOString());
  const old = timeOf('2020-01-15T10:30:00Z');
  assert.ok(today && !/2020/.test(today));
  assert.ok(old.length > today.length - 3 && /١٥|15/.test(old), 'an old message shows its day');
  assert.equal(FILTERS[0].key, '', 'the first question is «الكل»');
  assert.ok(FILTERS.every(f => f.label));
  assert.deepEqual(Object.keys(INTEREST_LABEL), ['hot', 'warm', 'cold', 'lost']);
});
