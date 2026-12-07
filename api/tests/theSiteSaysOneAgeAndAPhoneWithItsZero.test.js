'use strict';

// Logic sweep (second pass, the client's site), 26 Nov 2026: «عن المعهد» said «منذ 2010», «15 عاماً من التميز» in its header and «13+ عاماً من التميز الأكاديمي»
// beside the story — three ages on one page; and «أكّد رقمك» showed the client's number without its leading zero («1099988877»).

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

// Since 7 Dec 2026 the age is the institute's one figure (shared/instituteFigures.ts: institute.years; the founding year is worked out from it).
test('the About page has one age, the institute\'s one figure', () => {
  const page = read('client/pages/AboutUs.tsx');
  assert.ok(page.includes('const figures = instituteFigures(content);'));
  assert.ok(page.includes('${figures.years} عاماً'));
  assert.doesNotMatch(page, />13\+</);
  assert.doesNotMatch(page, /'15 عاماً'/);
});

test('the confirm card shows the number as a person reads it', () => {
  assert.match(read('client/components/student-dashboard/ConfirmPhoneCard.tsx'), /\{phoneShown\(phone\)\}/);
});
