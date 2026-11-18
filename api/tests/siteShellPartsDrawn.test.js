'use strict';
/**
 * The site's frame (client/App.tsx) was 609 lines with the lead-capture form, the floating WhatsApp button, the 404 page, the scroll/tracking effects and the two session notices
 * inside it. They are files of their own now (client/shell/). The 404 page is drawn; the route table stays in App.tsx.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const { renderAdmin } = require('./_renderAdmin');

const ROOT = path.join(__dirname, '..', '..');

test('the 404 page says so, and offers the home page and the courses', t => {
  let r = null;
  try { r = renderAdmin('client/shell/SiteExtras.tsx', { automaticJsx: true, external: ['react-router-dom'] }); } catch { r = null; }
  if (!r) return t.skip('admin dependencies are not installed here');
  const { MemoryRouter } = require(path.join(ROOT, 'admin', 'node_modules', 'react-router-dom'));
  const html = r.markup(r.React.createElement(MemoryRouter, null, r.React.createElement(r.module.NotFound)));
  for (const text of ['404', 'الصفحة غير موجودة', 'الرابط الذي تطلبته غير موجود أو تم حذفه.', 'الرئيسية', 'تصفح الكورسات']) assert.ok(html.includes(text), text);
  assert.match(html, /href="\/courses"/);
});

test('the frame keeps its route table and hands the widgets and notices to the shell folder', () => {
  const app = fs.readFileSync(path.join(ROOT, 'client', 'App.tsx'), 'utf8');
  for (const name of ['LeadCaptureWidget', 'WaFloat', 'NotFound', 'ScrollToTop', 'RouteTracker', 'ServerKeepalive', 'SessionTimeoutWarner', 'SessionEndedNotice']) {
    assert.ok(app.includes(`${name}`) && /from '\.\/shell\//.test(app), name);
    assert.doesNotMatch(app, new RegExp(`const ${name}\b`), `${name} is defined in client/shell/, not in App.tsx`);
  }
  assert.ok(app.split('\n').length < 260, 'App.tsx is the frame only');
  for (const file of ['LeadCaptureWidget.tsx', 'SiteExtras.tsx', 'RouteEffects.tsx', 'SessionNotices.tsx']) assert.ok(fs.existsSync(path.join(ROOT, 'client', 'shell', file)), file);
});
