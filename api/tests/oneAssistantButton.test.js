'use strict';
// «زرار واحد» (15 Nov 2026, the owner): the site has ONE chat button — «خدمة العملاء», the customer assistant — for a visitor and for a signed-in student alike; the old student assistant
// (second button, its own route) is gone. The widget is rendered for real (react-dom/server over the bundled component) with the site data stubbed for each kind of viewer.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
let render = null;
let skip = false;
before(async () => {
try {
  const esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild'));
  const stub = {
    name: 'stub-site-data',
    setup(build) {
      build.onResolve({ filter: /context\/SiteDataContext$/ }, () => ({ path: 'site-data-stub', namespace: 'stub' }));
      build.onLoad({ filter: /.*/, namespace: 'stub' }, () => ({ contents: 'export const useSiteData = () => globalThis.__site;', loader: 'js' }));
    },
  };
  const out = await esbuild.build({
    stdin: { contents: "import React from 'react'; import { renderToStaticMarkup } from 'react-dom/server'; import W from './components/CustomerAssistantWidget'; export const html = () => renderToStaticMarkup(React.createElement(W));", resolveDir: path.join(ROOT, 'client'), loader: 'tsx' },
    bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent', jsx: 'automatic', plugins: [stub],
    nodePaths: [path.join(ROOT, 'client', 'node_modules')], define: { 'import.meta.env': '{}' },
  });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  render = viewer => { globalThis.__site = { content: { 'footer.whatsapp': '201000000000' }, isAdmin: false, isStaff: false, ...viewer }; return module_.exports.html(); };
} catch (error) { if (fs.existsSync(path.join(ROOT, 'admin', 'node_modules', 'esbuild')) && fs.existsSync(path.join(ROOT, 'client', 'node_modules', 'react-dom'))) throw error; }
skip = !render && 'esbuild or the client dependencies are not installed';
});

const buttons = html => (html.match(/<button\b/g) || []).length;

test('a visitor and a signed-in student each see exactly one chat button; staff see none', t => {
  if (skip) return t.skip(skip);
  const visitor = render({ authUser: null });
  const student = render({ authUser: { uid: 'u1', email: 'student@example.test' } });
  for (const html of [visitor, student]) {
    assert.equal(buttons(html), 1, 'one button (the panel is closed)');
    assert.match(html, /aria-label="فتح خدمة العملاء"/);
  }
  assert.equal(render({ authUser: { uid: 'a' }, isStaff: true }), '');
  assert.equal(render({ authUser: { uid: 'a' }, isAdmin: true }), '');
});

test('the second assistant is gone: no widget file, no route, and the app mounts one', () => {
  assert.equal(fs.existsSync(path.join(ROOT, 'client', 'components', 'AiTutorWidget.tsx')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'api', 'routes', 'student-ai.js')), false);
  const { routeModules } = require('../lib/registerRoutes');
  assert.equal(routeModules.some(([, modulePath]) => /student-ai/.test(modulePath)), false);
  assert.ok(routeModules.some(([mount, modulePath]) => mount === '/api/customer-assistant' && modulePath === '../routes/customer-assistant'));
  const app = fs.readFileSync(path.join(ROOT, 'client', 'App.tsx'), 'utf8');
  assert.equal((app.match(/<CustomerAssistantWidget\b/g) || []).length, 1);
  assert.doesNotMatch(app, /AiTutorWidget/);
});
