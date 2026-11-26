'use strict';
/**
 * 25 Nov 2026, the owner: «خزنة الإداري» is a box of its own, not the Dokki desk's — the Dokki manager must neither see it nor record into it. The server reads a «خزنة …» as
 * the desk's cash only when it names nothing but the desk (lib/paymentChannels.js), and refuses a branch manager's payment into any other box (lib/branchBooks.js); the
 * payment dialog offers her the same boxes (shared/paymentMethods.ts isBranchManagerBox). Both rules are run here on the same names.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { ROOT } = require('./support/repo');
const { canonicalChannel, CASH_BOX } = require('../lib/paymentChannels');
const { assertBranchPaymentBox } = require('../lib/branchBooks');

function shared() {
  const js = require('node:module').stripTypeScriptTypes(fs.readFileSync(path.join(ROOT, 'shared', 'paymentMethods.ts'), 'utf8')).replace(/^export /gm, '');
  const box = { exports: {} };
  // eslint-disable-next-line no-new-func
  new Function('module', 'exports', `${js}\nmodule.exports = { isBranchManagerBox };`)(box, box.exports);
  return box.exports.isBranchManagerBox;
}

const DOKKI = ['خزنة الدقي', 'خزنة الدقي - كاش', 'كاش', 'نقدي', 'خزنة الفرع', 'فيزا الدقي', 'فودافون كاش 7722', 'فودافون كاش 4645', 'انستا باي', 'خزنة الدقي - انستا باي'];
const NOT_DOKKI = ['خزنة الإداري', 'خزنة التجمع', 'البنك السعودي', 'تحويل بنكي', 'أحمد السعودية', 'كاش التجمع'];
const manager = role => ({ isSuperAdmin: false, staffRecord: { role } });

test('«خزنة الإداري» is its own box, never the Dokki desk\'s cash; the desk\'s own spellings still are', () => {
  assert.equal(canonicalChannel('خزنة الإداري'), 'خزنة الإداري');
  for (const name of ['خزنة الدقي', 'خزنة الدقي - كاش', 'كاش', 'نقدي', 'خزنة', 'خزنة الفرع', 'CASH']) assert.equal(canonicalChannel(name), CASH_BOX, name);
});

test('the server refuses the Dokki manager\'s payment into a box that is not her branch\'s, and the dialog offers her the same boxes', () => {
  const offered = shared();
  for (const name of DOKKI) {
    assert.doesNotThrow(() => assertBranchPaymentBox(manager('DAQQI_MANAGER'), name), name);
    assert.equal(offered('DAQQI', name), true, name);
  }
  for (const name of NOT_DOKKI) {
    assert.throws(() => assertBranchPaymentBox(manager('DAQQI_MANAGER'), name), error => error.code === 'BRANCH_MANAGER_OWN_BOX_ONLY', name);
    assert.equal(offered('DAQQI', name), false, name);
  }
  assert.doesNotThrow(() => assertBranchPaymentBox(manager('ACCOUNTANT'), 'خزنة الإداري'), 'the accounts are not bound by it');
  assert.equal(offered('TAGAMOA', 'كاش التجمع'), true);
  assert.equal(offered('TAGAMOA', 'خزنة الدقي'), false);
});
