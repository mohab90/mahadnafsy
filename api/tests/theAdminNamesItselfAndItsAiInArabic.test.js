'use strict';
/**
 * 6 Dec 2026 report, U9 and U12: the admin's browser tab read «MahadNafsy System» (English, and the old name), and the AI assistant's badge and the inbox bot named the
 * model by its code («gemini-2.0-flash-lite»). Both now speak Arabic; the model's code stays in the badge's tooltip for whoever configures it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { read, codeOnly, bundle } = require('./support/repo');

test('the admin tab title is Arabic and carries the institute, not the old name', () => {
  const title = read('admin/index.html').match(/<title>([^<]*)<\/title>/)[1];
  assert.ok(/[؀-ۿ]/.test(title) && !/[A-Za-z]/.test(title), 'the title is not Arabic: ' + title);
  assert.ok(title.includes('معهد الدراسات النفسية') && !title.includes('مهاد'));
  assert.ok(codeOnly(read('admin/lib/brandTheme.ts')).includes('document.title = `لوحة الإدارة | ${name}`'));
});

const m = bundle('admin/lib/aiProviderLabel.ts');
test('the AI service is named in Arabic, an unknown one too', { skip: !m && 'admin dependencies are not installed here' }, () => {
  for (const provider of ['gemini', 'openai', 'claude', 'GEMINI', undefined, 'other']) assert.ok(!/[A-Za-z]/.test(m.aiProviderLabel(provider)), String(provider));
});

test('neither screen prints the model code as its label', () => {
  const ask = codeOnly(read('admin/pages/dashboard/tabs/AskAITab.tsx'));
  assert.ok(ask.includes('{aiProviderLabel(adminAiDraft.provider)}') && !ask.includes("adminAiDraft.model||'gemini"));
  const bot = codeOnly(read('admin/pages/dashboard/tabs/messaging/InboxBotPanel.tsx'));
  assert.ok(bot.includes('{aiProviderLabel(ai.provider)}') && !bot.includes('{ai.provider} · {ai.model}'));
});
