'use strict';
// The collection officer's and the online manager's overviews (admin/pages/dashboard/tabs/overview/CollectionOverview.tsx, OnlineManagerOverview.tsx, split out of OverviewTab),
// drawn for real: the collection officer's tiles show what the server added up, and a missing staff record draws nothing.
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
const skip = !server && 'admin dependencies not installed';

function load(file) {
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'overview', file)], bundle: true, write: false, format: 'cjs', platform: 'node',
    jsx: 'automatic', logLevel: 'silent', nodePaths: [nm], define: { 'import.meta.env': '{}' }, external: ['react', 'react-dom', 'react/jsx-runtime'],
    loader: { '.png': 'dataurl', '.svg': 'dataurl' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, id => (id === 'react/jsx-runtime' ? require(path.join(nm, 'react', 'jsx-runtime')) : id === 'react' ? React : require(path.join(nm, id))));
  return module.exports.default;
}
const noop = () => {};
const context = extra => ({
  currentStaff: { id: 's1', name: 'منى التحصيل', commissionRate: 2 },
  staffOverview: {
    clients: 42, money: { today: 1500, week: 9000, month: 80000, remaining: 12000 },
    installments: { overdue: { count: 7, rows: [] }, dueToday: { count: 3, rows: [] }, dueWeek: 11 }, last30: [],
  },
  collectionMonthlyTarget: 160000, setCollectionMonthlyTarget: noop, targetPeriod: '2026-11', isAdmin: false, isOnlineManager: false,
  subscribers: [], staffMembers: [], onlineTeamMembers: [], onlineUsers: [], courses: [], leads: [], consultations: [],
  notify: noop, setActiveTab: noop, navigate: noop, setKpiModal: noop, openFetched: noop, ...extra,
});

test('the collection officer\'s overview draws the server\'s figures', { skip }, () => {
  const Overview = load('CollectionOverview.tsx');
  const html = server.renderToStaticMarkup(React.createElement(Overview, context()));
  assert.match(html, /منى التحصيل/);
  assert.match(html, /42/, 'the client count');
  assert.match(html, /50%/, '80,000 of the 160,000 target');
  assert.match(html, /أقساط متأخرة/);
  assert.match(html, />7</, 'the overdue count the server sent');
});

test('without a staff record the role overviews draw nothing', { skip }, () => {
  for (const file of ['CollectionOverview.tsx', 'OnlineManagerOverview.tsx']) {
    assert.equal(server.renderToStaticMarkup(React.createElement(load(file), context({ currentStaff: null }))), '', file);
  }
});
