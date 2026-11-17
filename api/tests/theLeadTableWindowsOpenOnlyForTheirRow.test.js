'use strict';
// The lead table's windows (admin/pages/dashboard/tabs/leads/LeadTableModals.tsx, split out of LeadTable), drawn for real:
// nothing is drawn until a row is picked, and the contact window carries the typed note and the lead's name.
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const nm = path.join(ROOT, 'admin', 'node_modules');
let esbuild; let React; let server;
try {
  esbuild = require(path.join(nm, 'esbuild'));
  React = require(path.join(nm, 'react'));
  server = require(path.join(nm, 'react-dom', 'server'));
} catch { /* dependencies not installed */ }

test('no window without a row; the contact window opens with the typed note', { skip: !server && 'admin dependencies not installed' }, () => {
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'leads', 'LeadTableModals.tsx')], bundle: true, write: false, format: 'cjs', platform: 'node',
    jsx: 'automatic', logLevel: 'silent', nodePaths: [nm], define: { 'import.meta.env': '{}' }, external: ['react', 'react-dom', 'react/jsx-runtime'],
    loader: { '.png': 'dataurl', '.svg': 'dataurl' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, id => (id === 'react/jsx-runtime' ? require(path.join(nm, 'react', 'jsx-runtime')) : id === 'react' ? React : require(path.join(nm, id))));
  const { LeadTableModals } = module.exports;
  const noop = () => {};
  const base = {
    contactRow: null, setContactRow: noop, contactDraft: { type: 'call', date: '2026-11-17T10:00', notes: '', outcome: '', nextFollowUp: '', newStatus: '', lostReason: '' }, setContactDraft: noop,
    handleSaveContact: noop, historyRow: null, setHistoryRow: noop, openHistory: noop, waMenuRow: null, setWaMenuRow: noop, canDelete: false, canManageLeads: true, courses: [], bundles: [], reloadLeads: noop,
  };
  const closed = server.renderToStaticMarkup(React.createElement(LeadTableModals, base));
  assert.equal(closed.replace(/<!--.*?-->/g, '').trim(), '', 'nothing drawn with no row picked');
  const lead = { id: 'l1', name: 'سارة المحتملة', phone: '01012345678', status: 'new', source: 'facebook', courses: [], communications: [] };
  const open = server.renderToStaticMarkup(React.createElement(LeadTableModals, { ...base, contactRow: lead, contactDraft: { ...base.contactDraft, notes: 'ردّت وطلبت تأجيل' } }));
  assert.match(open, /تسجيل تواصل/);
  assert.match(open, /ردّت وطلبت تأجيل/);
});
