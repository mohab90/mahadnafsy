'use strict';
/**
 * Mobile review of 23 Nov 2026 («الـ mobile design لازم يتراجع في السيستم كله»): the staff use the panel on their phones.
 *
 * Measured on the lab at 375 px, every role's own menu: the toolbar icons were 32 px, the row icons of a card-table 36 px,
 * and 938 labels were drawn at 9, 10 or 11 px; the online manager's bar was 385 px wide on a 375 px phone, so its last
 * button was cut off; a Dokki schedule header ran off the screen. The layout is decided in the browser
 * (tools/lab/mobile-overflow-check.cjs measures it); what is pinned here is the wiring that keeps it that way.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = rel => fs.readFileSync(path.join(__dirname, '..', '..', rel), 'utf8').replace(/\r\n/g, '\n');
const phoneBlock = css => {
  // The last phone block that sets font sizes: the one added by this review.
  const blocks = css.split('@media (max-width: 767px) {').slice(1).map(b => b.slice(0, b.indexOf('\n}\n')));
  const block = blocks.find(b => b.includes('font-size: 12px'));
  assert.ok(block, 'index.css has no phone block that sets the small print to 12px');
  return block;
};

test('on a phone the 9, 10 and 11 px labels are 12 px, except a counter in a tiny circle', () => {
  const block = phoneBlock(read('admin/index.css'));
  for (const size of ['9', '10', '11']) assert.ok(block.includes(`.text-\\[${size}px\\]:not(.w-4)`), `.text-[${size}px] is not raised on a phone`);
  assert.ok(block.includes(':not(.h-5)'), 'a badge in a 16-20 px circle must keep its size');
});

test('on a phone every button, select and text field is at least 40 px tall; a card-table row icon is 40 square', () => {
  const css = read('admin/index.css');
  const block = phoneBlock(css);
  assert.match(block, /button:not\(\.absolute\):not\(\[data-compact\]\)[\s\S]*?\{ min-height: 40px; \}/);
  assert.match(block, /select:not\(\[data-compact\]\)/);
  assert.ok(block.includes('[role="button"]:not(.absolute):not([data-compact]) { min-width: 40px; }'), 'a one-character or icon-only button is 40 wide as well');
  assert.ok(block.includes('a[href]:not(.absolute):not([data-compact]):has(> svg:only-child) { min-width: 40px; min-height: 40px; }'), 'an icon link (call, WhatsApp) is 40 square');
  assert.ok(block.includes('a[href]:not(.absolute):not([data-compact]):not(p a) { min-height: 40px; }'), 'a link row is 40 tall');
  assert.match(css, /table\.rt-stack td button, table\.rt-stack td a\[href\] \{ min-width: 40px; min-height: 40px;/);
  assert.match(css, /\[data-touch\] button, \[data-touch\] a\[href\], \[data-touch\] select \{ min-height: 40px; \}/);
  assert.ok(!/min-height: 36px/.test(css), 'a 36 px touch rule is back');
});

test('the top bars draw their icons 40 px on a phone and fold into a second row instead of running off the screen', () => {
  const nav = read('admin/pages/dashboard/DashboardNavigation.tsx');
  assert.ok(!/[" ]w-8 h-8 rounded-xl/.test(nav), 'a bar icon is 32 px on a phone again');
  for (const file of ['admin/pages/dashboard/DashboardNavigation.tsx', 'admin/pages/dashboard/NotificationsBell.tsx', 'admin/pages/dashboard/MessagesBell.tsx']) {
    const src = read(file);
    assert.ok(src.includes('w-10 h-10 md:w-8 md:h-8'), `${file} has no 40 px phone icon`);
    assert.ok(!/(^|[^:\w-])w-8 h-8 rounded-xl/m.test(src), `${file} still draws an icon 32 px on a phone`);
  }
  // Both bars wrap on a phone; the icon group dissolves into the bar (display: contents) so a long role bar breaks icon by icon.
  assert.equal((nav.match(/flex flex-wrap md:flex-nowrap items-center gap-1 md:gap-2/g) || []).length, 2, 'both bars wrap on a phone');
  assert.equal((nav.match(/className="contents md:flex md:items-center md:gap-1\.5 md:flex-shrink-0"/g) || []).length, 2);
  // The mark is not drawn on a phone: it was 44 px of the width the icons need.
  assert.ok(nav.includes('<div className="hidden md:flex items-center flex-shrink-0">'));
});

test('the shared dialog fits a phone whose address bar is showing, and its close button is a finger wide', () => {
  const modal = read('shared/ui/Modal.tsx');
  assert.ok(modal.includes('max-h-[90dvh]') && modal.includes('max-h-[95dvh]'), 'the dialog is sized by vh, which is taller than the visible screen on a phone');
  assert.ok(modal.includes('w-10 h-10 sm:w-8 sm:h-8 rounded-full'), 'the close button is 32 px on a phone');
  assert.ok(modal.includes('flex flex-wrap items-center gap-2 justify-end'), 'a footer with three buttons has to wrap');
});

test('the screens the sweep found cut off now wrap or stack on a phone', () => {
  assert.ok(read('admin/pages/dashboard/tabs/daqqi/DaqqiScheduleHeader.tsx').includes('<div className="flex flex-wrap items-center gap-2">'), 'the Dokki schedule header runs off the screen');
  const quizzes = read('admin/pages/dashboard/tabs/QuizzesTab.tsx');
  assert.ok(quizzes.includes('flex flex-col md:flex-row gap-4 min-h-96') && quizzes.includes('w-full md:w-64'), 'the quiz course list and its panel are side by side on a phone');
  assert.ok(read('admin/pages/dashboard/tabs/DaqqiAttendanceTab.tsx').includes('flex flex-wrap md:flex-nowrap items-center'), 'the attendance round header runs off the screen');
});

test('the online manager\'s header summary (asked by every screen, 3-5 s at production scale) is a figures entry: kept 30 s, dropped by the first write', () => {
  const route = read('api/routes/admin/stafflists.js');
  const handler = route.slice(route.indexOf("router.get('/api/staff/online-manager-summary'"));
  assert.match(handler.slice(0, 2500), /await cached\(`figures:online-manager-summary:\$\{tenantId\}:\$\{sc\.where\}:\$\{JSON\.stringify\(sc\.params\)\}:\$\{today\}`, 30 \* 1000/);
  assert.match(handler.slice(0, 5500), /res\.json\(payload\);/);
});

test('the overflow check refuses anything but a local origin and measures what this review fixed', () => {
  const tool = read('tools/lab/mobile-overflow-check.cjs');
  assert.match(tool, /\(127\\\.0\\\.0\\\.1\|localhost\)/);
  for (const what of ['scrollWidth', 'tapSmall', 'tinyFont', 'cutOff', 'measureModal']) assert.ok(tool.includes(what), `the check no longer measures ${what}`);
});
