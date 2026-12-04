'use strict';
/**
 * 4 Dec 2026, the evaluation: the reports' lead sources listed «الصحة النفسية» (5,018 leads) and «صحة نفسية» (2,216) as two sources, «عرض 24 ساعة» and «عرض 24 ساعه»
 * too, and «chatbot» read «أخرى». A spelling of one of the names (article, hamza, ya, ta marbuta) is that name — on the server (lib/leadSourceLabels.js) and its
 * twin on the screens (shared/leadSourceLabel.ts) alike.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { leadSourceLabel } = require('../lib/leadSourceLabels');
const { ROOT } = require('./support/repo');

test('the spellings of one source read as one name; other Arabic text stays as typed', () => {
  for (const raw of ['الصحة النفسية', 'صحة نفسية', 'الصحه النفسيه', ' صحه  نفسيه ']) assert.equal(leadSourceLabel(raw), 'الصحة النفسية', raw);
  assert.equal(leadSourceLabel('عرض 24 ساعه'), 'عرض 24 ساعة');
  assert.equal(leadSourceLabel('chatbot'), 'شات الـAI');
  for (const raw of ['الشيت الرئيسي', 'دولي قديم', 'محلي جديد — منقول']) assert.equal(leadSourceLabel(raw), raw);
});

test('the screens\' twin knows the same names', () => {
  const twin = fs.readFileSync(path.join(ROOT, 'shared/leadSourceLabel.ts'), 'utf8');
  assert.match(twin, /const ARABIC_NAMES = \['الصحة النفسية', 'عرض 24 ساعة'\];/);
  assert.match(twin, /chatbot: 'ai_chat'/);
  assert.match(fs.readFileSync(path.join(ROOT, 'api/lib/leadSourceLabels.js'), 'utf8'), /const ARABIC_NAMES = \['الصحة النفسية', 'عرض 24 ساعة'\];/);
});
