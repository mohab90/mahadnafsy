'use strict';
// The owner's rule (docs/SITE_CURRENCY_RULE_AR.md): Egypt sees pounds, Saudi Arabia riyals, the rest of the world — and a country nobody could tell — dollars.
const test = require('node:test');
const assert = require('node:assert/strict');
const { currencyForCountry, COUNTRY_CURRENCY, WORLD_CURRENCY } = require('../lib/siteCurrency');
const clientContext = require('../lib/clientContext');

test('Egypt is pounds, Saudi Arabia riyals, everywhere else dollars', () => {
  assert.equal(currencyForCountry('EG'), 'EGP');
  assert.equal(currencyForCountry('SA'), 'SAR');
  assert.equal(currencyForCountry('eg'), 'EGP');
  for (const code of ['AE', 'US', 'KW', 'GB', 'DE', 'SD']) assert.equal(currencyForCountry(code), 'USD', code);
  assert.deepEqual({ ...COUNTRY_CURRENCY }, { EG: 'EGP', SA: 'SAR' }, 'only these two countries have a currency of their own');
  assert.equal(WORLD_CURRENCY, 'USD');
});

test('a country that could not be told is dollars', () => {
  for (const unknown of [null, undefined, '', 'XX', 'T1']) assert.equal(currencyForCountry(clientContext.normalizeCountryCode(unknown)), 'USD');
});

test('the server context uses this one function', () => {
  assert.equal(clientContext.currencyForCountry, currencyForCountry);
});

test('the source rule fails on a second country-to-currency mapping and passes on the one place', async () => {
  const { pathToFileURL } = require('node:url');
  const path = require('node:path');
  const { RULES, checkRule } = await import(pathToFileURL(path.join(__dirname, '..', '..', 'tools', 'source-rules.mjs')).href);
  const rule = RULES.find(entry => entry.id === 'one-country-currency-mapping');
  assert.ok(rule);
  const run = text => checkRule(rule, () => text, () => [], () => ['api/lib/x.js']);
  assert.equal(run("const c = countryCode === 'SA' ? 'SAR' : 'USD';").length > 0, true);
  assert.equal(run("const table = { EG: 'EGP', SA: 'SAR' };").length > 0, true);
  assert.equal(run("const c = currencyForCountry(countryCode);").length, 0);
});
