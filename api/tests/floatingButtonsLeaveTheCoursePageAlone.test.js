'use strict';
/**
 * On a phone the course page has a sticky bar (price, «احجز», «كلّموني») and the site floats two buttons: WhatsApp and «استفسر الآن».
 * They covered the trust badges under the first button and sat 9 rem up, far from the bar (14 Nov 2026 live audit, 375 px wide).
 * Where the bar is on the page, «استفسر الآن» steps aside (the bar carries the same request), and WhatsApp shrinks and rests above it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { read, codeOnly } = require('./support/repo');

test('the floating buttons carry the classes the sticky-bar rules address', () => {
  const app = ['client/App.tsx', 'client/shell/LeadCaptureWidget.tsx', 'client/shell/SiteExtras.tsx'].map(read).join('\n');
  assert.match(app, /className="floating-action floating-inquiry fixed /);
  assert.match(app, /className="floating-action floating-wa fixed /);
});

test('with the course page\'s bar on a phone, the inquiry button is gone and WhatsApp rests just above the bar', () => {
  const css = read('client/index.css');
  const phone = css.slice(css.indexOf('@media (max-width: 1023px) {\n  body:has([data-sticky-cta="lg"])'));
  const block = phone.slice(0, phone.indexOf('\n}'));
  assert.match(block, /\.floating-action \{ bottom: 6\.25rem; \}/);
  assert.match(block, /\.floating-inquiry \{ display: none; \}/);
  assert.match(block, /\.floating-wa \{ left: 0\.75rem; width: 2\.75rem; height: 2\.75rem; \}/);
  // 6.25 rem clears the bar: 0.75 rem above, a 50 px button, 1 rem below (MobileStickyCta).
  assert.match(codeOnly(read('client/pages/course-details-sections/MobileStickyCta.tsx')), /pb-\[max\(1rem,env\(safe-area-inset-bottom\)\)\] pt-3/);
});
