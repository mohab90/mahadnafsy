'use strict';
// The Dokki schedule row (admin/pages/dashboard/tabs/daqqi/DaqqiRoundRow.tsx), drawn for real: the manager gets the status list, the reception desk gets the status as a label
// (the server refuses it as well: receptionCannotChangeARoundsStatus.integration.test.js).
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

function draw(canChangeStatus) {
  const out = esbuild.buildSync({
    entryPoints: [path.join(ROOT, 'admin', 'pages', 'dashboard', 'tabs', 'daqqi', 'DaqqiRoundRow.tsx')], bundle: true, write: false, format: 'cjs', platform: 'node',
    jsx: 'automatic', logLevel: 'silent', nodePaths: [nm], define: { 'import.meta.env': '{}' }, external: ['react', 'react-dom', 'react/jsx-runtime'],
    loader: { '.png': 'dataurl', '.svg': 'dataurl' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, id => (id === 'react/jsx-runtime' ? require(path.join(nm, 'react', 'jsx-runtime')) : id === 'react' ? React : require(path.join(nm, id))));
  const noop = () => {};
  const round = { id: 'r1', code: '9001', courseId: 'c1', status: 'active', startDate: '2026-11-01', dayOfWeek: 'السبت', timeSlot: 'مساءً', instructorName: 'م', receptionName: '', attendees: [], postponedWeeks: [], currentLecture: 1 };
  const props = {
    index: 0, coursePath: '', canChoosePath: false, canChangeStatus, onChoosePath: noop, isAdmin: false, resetDaqqiPayDraft: noop, setDaqqiCommModal: noop, localComms: {},
    setDaqqiToskeenSubId: noop, deleteDaqqiRound: async () => true, attendanceCounts: {}, navigate: noop, round, courses: [], subscribers: [], bundles: [], daqqiRounds: [round],
    daqqiExpandedId: '', setDaqqiExpandedId: noop, setDaqqiEditRoundId: noop, setDaqqiEditDraft: noop, setDaqqiAddClientsRoundId: noop, setDaqqiAddClientsSel: noop,
    setDaqqiPayModal: noop, setDaqqiPostponeModal: noop, setDaqqiTransferModal: noop, handleDaqqiMarkAttendance: noop, handleDaqqiUnmarkAttendance: noop,
    handleDaqqiMarkWeek: noop, handleRemoveAttendeeFromRound: noop, doUpdateRound: async () => true, notify: noop,
  };
  const Row = module.exports.DaqqiRoundRow;
  return server.renderToStaticMarkup(React.createElement('table', null, React.createElement('tbody', null, React.createElement(Row, props))));
}

test('a manager changes a round\'s status from a list; the reception desk only sees it', { skip: !server && 'admin dependencies not installed' }, () => {
  const manager = draw(true);
  assert.match(manager, /<select[^>]*>\s*<option value="new">/, 'the manager has the status list');
  const reception = draw(false);
  assert.doesNotMatch(reception, /<option value="finished">/, 'the reception desk has no status list');
  assert.match(reception, /شغال/, 'it still shows the status');
});
