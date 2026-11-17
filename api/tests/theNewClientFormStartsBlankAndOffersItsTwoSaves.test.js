'use strict';
// «مشترك جديد» on the clients screens (admin/pages/dashboard/tabs/online-clients-sections/useNewClientForm.ts), the real module drawn through a probe: closed, a blank draft, and the two ways to save.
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

test('the form starts closed with a blank draft and offers the account and the booking saves', { skip: !server && 'admin dependencies not installed' }, () => {
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'online-clients-sections', 'useNewClientForm.ts')], bundle: true, write: false, format: 'cjs', platform: 'node',
    jsx: 'automatic', logLevel: 'silent', nodePaths: [nm], define: { 'import.meta.env': '{}' }, external: ['react', 'react-dom', 'react/jsx-runtime'],
    loader: { '.png': 'dataurl', '.svg': 'dataurl' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, id => (id === 'react/jsx-runtime' ? require(path.join(nm, 'react', 'jsx-runtime')) : id === 'react' ? React : require(path.join(nm, id))));
  let seen;
  const Probe = () => {
    seen = module.exports.useNewClientForm({ notify: () => {}, physicalBranchKey: 'DAQQI', newClientBranch: 'DAQQI', isCollectionStaff: false, isDaqqiClientsTab: true, courses: [], bundles: [], reloadSubscribers: async () => {}, reloadPage: () => {} });
    return null;
  };
  server.renderToStaticMarkup(React.createElement(Probe));
  assert.equal(seen.omNewSubOpen, false);
  assert.equal(seen.omNewSubSaving, false);
  assert.equal(seen.omNewSubDraft.name, '');
  assert.equal(typeof seen.submitNewAccount, 'function');
  assert.equal(typeof seen.submitNewBooking, 'function');
});
