'use strict';
/**
 * 6 Dec 2026 report, U16: on a phone the two floating buttons at the bottom-left («بحث في كل العملاء» and «واتسابي») covered the corner of the cards — the «…» of a
 * lead's card while scrolling the list. They step aside while the page scrolls down and come back on the way up or near the top; from md up nothing changes.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle, read, codeOnly } = require('./support/repo');

const m = bundle('admin/hooks/useTuckOnScroll.ts');
test('down tucks them, up or the top brings them back, a tremble changes nothing', { skip: !m && 'admin dependencies are not installed here' }, () => {
  assert.equal(m.nextTucked(false, 300, 400), true);
  assert.equal(m.nextTucked(true, 400, 300), false);
  assert.equal(m.nextTucked(true, 400, 404), true, 'a 4px tremble keeps them tucked');
  assert.equal(m.nextTucked(false, 400, 396), false);
  assert.equal(m.nextTucked(true, 120, 40), false, 'near the top they always show');
  assert.equal(m.nextTucked(false, 10, 60), false, 'and stay while the page has barely moved');
});

test('both buttons take the classes, which act only below md', () => {
  for (const rel of ['admin/pages/dashboard/DashboardQuickBooking.tsx', 'admin/pages/dashboard/WhatsAppBubble.tsx']) {
    const source = codeOnly(read(rel));
    assert.ok(source.includes('const tuck = useTuckOnScroll();') && /md:left-6 \$\{tuck\}`\}/.test(source), rel);
  }
  const hook = codeOnly(read('admin/hooks/useTuckOnScroll.ts'));
  const classes = hook.match(/'(max-md:[^']+)'/)[1].split(' ');
  assert.ok(classes.every(c => c.startsWith('max-md:')), 'a class without max-md: would hide them on the desktop too');
  assert.ok(classes.includes('max-md:pointer-events-none'), 'a hidden button must not take the tap meant for the card under it');
});
