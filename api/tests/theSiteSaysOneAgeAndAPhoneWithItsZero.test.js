'use strict';

// Logic sweep (second pass, the client's site), 26 Nov 2026: «عن المعهد» said «منذ 2010», «15 عاماً من التميز» in its header and «13+ عاماً من التميز الأكاديمي»
// beside the story — three ages on one page; and «أكّد رقمك» showed the client's number without its leading zero («1099988877»).

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('the About page has one age, worked out from the founding year', () => {
  const page = read('client/pages/AboutUs.tsx');
  assert.match(page, /const YEARS_SINCE_FOUNDING = new Date\(\)\.getFullYear\(\) - FOUNDED;/);
  assert.doesNotMatch(page, />13\+</);
  assert.doesNotMatch(page, /'15 عاماً'/);
});

test('the confirm card shows the number as a person reads it', () => {
  assert.match(read('client/components/student-dashboard/ConfirmPhoneCard.tsx'), /\{phoneShown\(phone\)\}/);
});
