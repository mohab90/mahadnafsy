'use strict';
// Report 32a4b5df, H-03: the payment dialog's list of boxes read the raw typed names, so «فودفوان كاس 1010» (a misspelling the owner already merged into
// «فودافون كاش 1010») was offered beside the real box, and the same wallet showed as two boxes. The list is read through the boxes' own catalogue.
const test = require('node:test');
const assert = require('node:assert/strict');
const { buildCatalog, offeredBoxes } = require('../lib/boxCatalog');

const catalog = buildCatalog(['فودافون كاش 1010', 'انستا باي 7720', 'خزنة الدقي - كاش'], new Map([['فودفوان كاس 1010', 'فودافون كاش 1010'], ['انستا باي', 'انستا باي 7720']]));

test('a merged misspelling is one box with its right spelling, and the money adds up', () => {
  const offered = offeredBoxes([
    { box: 'فودافون كاش 1010', currency: 'EGP', payments: 24, egp: 36585 },
    { box: 'فودفوان كاس 1010', currency: 'EGP', payments: 149, egp: 199120 },
    { box: 'انستا باي 7720', currency: 'EGP', payments: 300, egp: 447851 },
    { box: 'انستا باي', currency: 'EGP', payments: 20, egp: 36279 },
  ], catalog);
  assert.deepEqual(offered, [
    { box: 'انستا باي 7720', payments: 320, egp: 484130 },
    { box: 'فودافون كاش 1010', payments: 173, egp: 235705 },
  ]);
});

test('a name that reads to no listed box keeps what was typed, and a tenant with no list changes nothing', () => {
  assert.deepEqual(offeredBoxes([{ box: 'بوكس غريب', currency: 'EGP', payments: 1, egp: 5 }], catalog), [{ box: 'بوكس غريب', payments: 1, egp: 5 }]);
  assert.deepEqual(offeredBoxes([{ box: 'كاش', currency: 'EGP', payments: 2, egp: 9 }], null), [{ box: 'كاش', payments: 2, egp: 9 }]);
});
