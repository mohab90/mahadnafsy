'use strict';
// «زرار واحد» (23 Nov 2026, the owner): the site has ONE floating contact button, «استفسر الآن». The separate chat button is gone; the form it opens turns into the customer assistant once it is
// sent, and a signed-in client goes straight to the assistant. The widget is rendered for real (react-dom/server over the bundled component) with the site data stubbed for each kind of viewer,
// and the two requests the panel makes are run against a fake fetch.
const { test, before } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..', '..');
let api = null;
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
  const entry = `import React from 'react'; import { renderToStaticMarkup } from 'react-dom/server';
    import { LeadCaptureWidget } from './shell/LeadCaptureWidget';
    export * from './lib/inquiryChat';
    export const html = open => renderToStaticMarkup(React.createElement(LeadCaptureWidget, { initialOpen: open }));`;
  const out = await esbuild.build({
    stdin: { contents: entry, resolveDir: path.join(ROOT, 'client'), loader: 'tsx' },
    bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent', jsx: 'automatic', plugins: [stub],
    nodePaths: [path.join(ROOT, 'client', 'node_modules')], define: { 'import.meta.env': '{}' },
  });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, require);
  api = {
    ...module_.exports,
    render: (viewer, open = false, storage = {}) => {
      globalThis.__site = { content: { 'footer.whatsapp': '201000000000' }, isAdmin: false, isStaff: false, ...viewer };
      globalThis.localStorage = { getItem: key => storage[key] ?? null, setItem() {}, removeItem() {} };
      try { return module_.exports.html(open); } finally { delete globalThis.localStorage; }
    },
  };
} catch (error) { if (fs.existsSync(path.join(ROOT, 'admin', 'node_modules', 'esbuild')) && fs.existsSync(path.join(ROOT, 'client', 'node_modules', 'react-dom'))) throw error; }
skip = !api && 'esbuild or the client dependencies are not installed';
});

const buttons = html => (html.match(/<button\b/g) || []).length;
const student = { uid: 'u1', email: 'mona@example.test', displayName: 'منى الأولى' };

test('a visitor and a signed-in client each see exactly one floating button, «استفسر الآن»; staff see none', t => {
  if (skip) return t.skip(skip);
  for (const viewer of [{ authUser: null }, { authUser: student }]) {
    const html = api.render(viewer);
    assert.equal(buttons(html), 1, 'one button (the panel is closed)');
    assert.match(html, /aria-label="استفسر الآن"/);
    assert.doesNotMatch(html, /خدمة العملاء/, 'no second chat button');
  }
  assert.equal(api.render({ authUser: { uid: 'a' }, isStaff: true }), '');
  assert.equal(api.render({ authUser: { uid: 'a' }, isAdmin: true }), '');
});

test('opened by a visitor it is the inquiry form; by a signed-in client or a visitor who already sent one, it is the chat', t => {
  if (skip) return t.skip(skip);
  const form = api.render({ authUser: null }, true);
  assert.match(form, /أرسل استفساري/);
  assert.match(form, /<textarea/);
  assert.doesNotMatch(form, /اكتب سؤالك هنا/, 'no chat input before the form is sent');
  const signed = api.render({ authUser: student }, true);
  assert.match(signed, /اكتب سؤالك هنا/);
  assert.doesNotMatch(signed, /أرسل استفساري/, 'his details are known: no form');
  const returning = api.render({ authUser: null }, true, { 'mahad-enquiry-token': 'abc.def' });
  assert.match(returning, /اكتب سؤالك هنا/);
  assert.doesNotMatch(returning, /أرسل استفساري/);
});

test('the assistant greets by first name', t => {
  if (skip) return t.skip(skip);
  assert.match(api.greeting('هبة محمود', { filed: true }), /^أهلًا يا هبة 👋 وصلنا استفسارك/);
  assert.match(api.greeting('', { filed: false }), /^أهلًا بيك 👋/);
});

test('form then chat: the question is filed first, then handed to the assistant with the enquiry token, and a signed-in client sends his own token instead', async t => {
  if (skip) return t.skip(skip);
  const calls = [];
  const fake = async (url, options) => {
    calls.push({ url, options, body: JSON.parse(options.body) });
    return String(url).includes('/enquiry')
      ? { ok: true, json: async () => ({ ok: true, token: 'tok.sig', department: 'المبيعات' }) }
      : { ok: true, json: async () => ({ ok: true, reply: 'السعر 3,000 جنيه', handoff: { kind: 'lead' } }) };
  };
  const form = { name: ' هبة ', phone: '01019705555', email: '', message: ' كام سعر CBT؟ ', department: 'sales' };
  const filed = await api.sendEnquiry(form, fake);
  assert.deepEqual(filed, { token: 'tok.sig', department: 'المبيعات' });
  assert.equal(calls[0].url, '/api/public/enquiry');
  assert.deepEqual(calls[0].body, { name: 'هبة', phone: '01019705555', email: '', message: 'كام سعر CBT؟', department: 'sales' });

  const welcome = { id: 'welcome', role: 'assistant', content: 'أهلًا' };
  const first = await api.askAssistant({ history: [welcome], text: 'كام سعر CBT؟', enquiryToken: filed.token }, fake);
  assert.equal(calls[1].url, '/api/customer-assistant/chat');
  assert.deepEqual(calls[1].body, { messages: [{ role: 'user', content: 'كام سعر CBT؟' }], enquiryToken: 'tok.sig' }, 'the question reaches the assistant; the greeting does not');
  assert.equal(calls[1].options.headers.Authorization, undefined);
  assert.deepEqual(first, { reply: 'السعر 3,000 جنيه', handoff: { kind: 'lead' } });

  // He keeps chatting: the earlier turns go with the next one, notes do not.
  const history = [welcome, { id: '1', role: 'user', content: 'كام سعر CBT؟' }, { id: '2', role: 'assistant', content: 'السعر 3,000 جنيه' }, { id: '3', role: 'note', content: '✅' }];
  await api.askAssistant({ history, text: 'وإمتى بتبدأ؟', enquiryToken: filed.token }, fake);
  assert.deepEqual(calls[2].body.messages.map(message => message.role), ['user', 'assistant', 'user']);

  await api.askAssistant({ history: [], text: 'ايه مدفوعاتي؟', authToken: 'jwt' }, fake);
  assert.equal(calls[3].options.headers.Authorization, 'Bearer jwt');
  assert.equal('enquiryToken' in calls[3].body, false);
  await assert.rejects(api.sendEnquiry(form, async () => ({ ok: false, json: async () => ({ error: 'اكتب استفسارك' }) })), /اكتب استفسارك/);
});

test('the stylesheet is built from the shell folder too, where the button and its panel are written', () => {
  const config = fs.readFileSync(path.join(ROOT, 'client', 'tailwind.config.js'), 'utf8');
  assert.match(config, /'\.\/shell\/\*\*\/\*\.\{ts,tsx\}'/, 'a class used only under client/shell would not exist in the built CSS');
});

test('a sales enquiry is still counted as a lead (and only a sales one, QA 53), and the app mounts one contact button and no second chat', () => {
  const widget = fs.readFileSync(path.join(ROOT, 'client', 'shell', 'LeadCaptureWidget.tsx'), 'utf8');
  assert.match(widget, /if \(form\.department === 'sales'\) trackLead\(\{ source: 'enquiry:sales' \}\)/, 'a complaint or an HR question is not an ad conversion');
  assert.equal((widget.match(/trackLead\(/g) || []).length, 1, 'one call');
  assert.match(widget, /sendEnquiry\(form\)[\s\S]{0,400}trackLead\(/, 'counted after the question is filed');
  const app = fs.readFileSync(path.join(ROOT, 'client', 'App.tsx'), 'utf8');
  assert.equal((app.match(/<LeadCaptureWidget\b/g) || []).length, 1);
  assert.doesNotMatch(app, /CustomerAssistantWidget/);
  assert.equal(fs.existsSync(path.join(ROOT, 'client', 'components', 'CustomerAssistantWidget.tsx')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'client', 'components', 'AiTutorWidget.tsx')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'api', 'routes', 'student-ai.js')), false);
  const { routeModules } = require('../lib/registerRoutes');
  assert.ok(routeModules.some(([mount, modulePath]) => mount === '/api/customer-assistant' && modulePath === '../routes/customer-assistant'), 'the route the panel talks to stays mounted');
  const css = fs.readFileSync(path.join(ROOT, 'client', 'index.css'), 'utf8');
  assert.doesNotMatch(css, /\.floating-inquiry, \.floating-wa \{ display: none; \}/, '«استفسر الآن» is the one button on a phone');
});
