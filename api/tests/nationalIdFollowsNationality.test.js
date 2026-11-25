'use strict';
/**
 * 24 Nov 2026, the owner: «عميل مش مصري والسيستم طالب منه رقم قومي 14 رقم». The Egyptian 14 digits are asked of an Egyptian only; anyone else gives a passport or
 * residence number of 5–20 letters or digits. Which one is asked follows the NATIONALITY — the tier's own when it names one, else the client's record — not the price
 * (a foreigner booked at a Dokki or Egypt-online price was held to 14 digits). The server's rule and the booking dialog's mirror answer the same cases.
 * Run: npm run test:unit
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { checkNationalId, nationalIdIsEgyptian, validateBookingIdentity } = require('../lib/bookingIdentity');
const { ROOT } = require('./support/repo');

function adminMirror() {
  let esbuild;
  try { esbuild = require(path.join(ROOT, 'admin', 'node_modules', 'esbuild')); } catch { return null; }
  const out = esbuild.buildSync({
    stdin: { contents: `export { nationalIdIsEgyptian, nationalIdProblem } from ${JSON.stringify(path.join(ROOT, 'admin/lib/bookingIdentity'))};`, resolveDir: ROOT, loader: 'ts' },
    bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent', nodePaths: [path.join(ROOT, 'admin', 'node_modules')], define: { 'import.meta.env': '{}' },
  });
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, require);
  return module.exports;
}
const admin = adminMirror();

const CASES = [
  // [nationality on record, price tier, egyptian?]
  ['EGYPTIAN', 'DAQQI', true],
  ['NON_EGYPTIAN_EGYPT', 'DAQQI', false],
  ['SAUDI_RESIDENT', null, false],
  ['INTERNATIONAL', 'ONLINE_EGYPT', true],          // the desk picked the Egyptian online tier: it says Egyptian
  ['EGYPTIAN', 'ONLINE_EGYPT_FOREIGN', false],      // the desk picked the foreign tier
  [null, 'DAQQI_FOREIGN', false],
  [null, 'TAGAMOA', true],
  [null, null, true],                               // nothing known, no tier: the Egyptian ID, as before
  [null, 'ONLINE_SAUDI', false],
  ['non_egyptian_egypt', null, false],              // the record's spelling does not matter
];

test('the nationality decides which ID is asked for, on the server and in the booking dialog alike', () => {
  for (const [nationality, priceTier, egyptian] of CASES) {
    assert.equal(nationalIdIsEgyptian({ nationality, priceTier }), egyptian, `server: ${nationality} / ${priceTier}`);
    if (admin) assert.equal(admin.nationalIdIsEgyptian({ nationality, priceTier }), egyptian, `dialog: ${nationality} / ${priceTier}`);
  }
});

test('an Egyptian gives 14 digits; a non-Egyptian a passport of 5–20 letters or digits', () => {
  assert.equal(checkNationalId('29901011234567', { egyptian: true }).ok, true);
  assert.equal(checkNationalId('A1234567', { egyptian: true }).ok, false, 'a passport is not an Egyptian national ID');
  assert.match(checkNationalId('A1234567', { egyptian: true }).error, /14 رقم/);
  assert.deepEqual(checkNationalId('a1234567', { egyptian: false }), { ok: true, value: 'A1234567' });
  assert.equal(checkNationalId('12345678901234', { egyptian: false }).ok, true, 'digits alone are a fine residence number');
  assert.equal(checkNationalId('A12', { egyptian: false }).ok, false, 'too short');
  assert.equal(checkNationalId('A'.repeat(21), { egyptian: false }).ok, false, 'too long');
  assert.equal(checkNationalId('A123-456#', { egyptian: false }).ok, false, 'letters and digits only');
  if (admin) {
    assert.equal(admin.nationalIdProblem('A1234567', false), '');
    assert.notEqual(admin.nationalIdProblem('A1234567', true), '');
    assert.notEqual(admin.nationalIdProblem('A12', false), '');
  }
});

test('a foreign client booked at a Dokki price is no longer refused for a passport', () => {
  const client = { nameAr: 'جون مايكل سميث', nameEn: 'John Michael Smith', nationalId: 'P9876543', phoneConfirmed: true };
  const before = validateBookingIdentity(client, { egyptian: true });
  assert.equal(before.ok, false, 'held to 14 digits, as the price alone decided');
  const now = validateBookingIdentity(client, { egyptian: nationalIdIsEgyptian({ nationality: 'NON_EGYPTIAN_EGYPT', priceTier: 'DAQQI' }) });
  assert.equal(now.ok, true, JSON.stringify(now));
  assert.equal(now.identity.nationalId, 'P9876543');
});
