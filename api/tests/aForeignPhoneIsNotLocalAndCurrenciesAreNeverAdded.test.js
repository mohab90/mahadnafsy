'use strict';
/**
 * 17 Dec 2026 live test: clients with a Saudi (966) or Sudanese (249) phone were «🇪🇬 محلي» with Egyptian prices, and a Saudi client's card added a riyal payment
 * into a pound total («دفع 800 ج.م + 800 ج.م + 1,096 ر.س» → «الإجمالي: دفع 2,696 ج.م»). The market is one rule on each side (api/lib/clientMarket.js marketOf,
 * admin onlineClientsUtils.ts subscriberMarket) that reads the phone when the recorded market, the money and the branch say nothing; the card's total is per currency.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');
const { renderAdmin } = require('./_renderAdmin');
const { phoneMarket } = require('../lib/phoneNumber');
const { marketOf, clientCurrency } = require('../lib/clientMarket');

const PHONES = [
  ['01012345678', 'local'], ['1012345678', 'local'], ['+201012345678', 'local'],
  ['966501234567', 'saudi'], ['0501234567', 'saudi'], ['501234567', 'saudi'],
  ['249912345678', 'intl'], ['+44 7700 900123', 'intl'],
  ['8888888888', null], ['01000000000', null], ['', null], [null, null], ['0223456789', null],
];

test('the phone names a market: Egyptian mobile local, 966 or a 5… mobile Saudi, any other country code abroad, a filler or landline nothing', () => {
  for (const [phone, market] of PHONES) assert.equal(phoneMarket(phone), market, String(phone));
});

test('the market: recorded first, then the latest collected payment, then the branch, then the phone, then local', () => {
  const online = { branch: 'ONLINE_EGYPT' };
  assert.equal(marketOf({ ...online, phone: '966501234567' }), 'saudi', 'a Saudi phone with nothing else is not local');
  assert.equal(clientCurrency({ ...online, phone: '966501234567' }), 'SAR');
  assert.equal(marketOf({ ...online, phone: '249912345678' }), 'intl');
  assert.equal(clientCurrency({ ...online, phone: '249912345678' }), 'USD');
  assert.equal(marketOf({ ...online, phone: '966501234567', market: 'local' }), 'local', 'the desk recorded it local: local');
  assert.equal(marketOf({ ...online, phone: '966501234567', paymentHistory: [{ currency: 'EGP', at: '2026-10-01', status: 'paid' }] }), 'local', 'they pay in pounds');
  assert.equal(marketOf({ branch: 'ONLINE_ABROAD', phone: '01012345678' }), 'intl', 'the branch comes before the phone');
  assert.equal(marketOf({ ...online, phone: '01012345678' }), 'local');
  assert.equal(marketOf({ ...online, phone: '8888888888' }), 'local');
  assert.equal(clientCurrency({ branch: 'DAQQI', phone: '966501234567' }), 'EGP', 'a Dokki client is priced in pounds whatever the phone');
});

test('the panel reads the same market and the same phone rule as the server', t => {
  const utils = bundle('admin/pages/dashboard/tabs/onlineClientsUtils.ts');
  const links = bundle('shared/links/whatsappLink.ts');
  if (!utils || !links) return t.skip('admin dependencies are not installed here');
  for (const [phone, market] of PHONES) assert.equal(links.phoneMarket(phone), market, String(phone));
  const cases = [
    { branch: 'ONLINE_EGYPT', phone: '966501234567' }, { branch: 'ONLINE_EGYPT', phone: '249912345678' }, { branch: 'ONLINE_EGYPT', phone: '01012345678', market: 'saudi' },
    { branch: 'ONLINE_EGYPT', phone: '966501234567', paymentHistory: [{ currency: 'EGP', at: '2026-10-01', status: 'paid' }] }, { branch: 'ONLINE_SAUDI', phone: '' },
  ];
  for (const client of cases) assert.equal(utils.subscriberMarket(client), marketOf(client), JSON.stringify(client));
});

test('the client card totals each currency on its own: riyals are never added into pounds', t => {
  const r = renderAdmin('admin/pages/dashboard/tabs/online-clients-sections/ClientCard.tsx', { automaticJsx: true });
  if (!r) return t.skip('admin dependencies are not installed here');
  const courses = [
    { id: 'a', label: 'كورس أ', expected: 800, paid: 800, remaining: 0, currency: 'EGP' },
    { id: 'b', label: 'كورس ب', expected: 1000, paid: 800, remaining: 200, currency: 'EGP' },
    { id: 'c', label: 'كورس ج', expected: 1080, paid: 1096, remaining: 0, currency: 'SAR' },
  ];
  assert.deepEqual(r.module.totalsByCurrency(courses), [{ currency: 'EGP', paid: 1600, owed: 200 }, { currency: 'SAR', paid: 1096, owed: 0 }]);
  const noop = () => {};
  const html = r.markup(r.React.createElement(r.module.default, {
    row: { id: 's1', name: 'عميل سعودي', phone: '966501234567', status: 'active' }, clientCode: 'C1', selected: false, onToggle: noop, onOpen: noop, place: '', createdAt: '',
    courses, statusCell: null, salesCell: null, housingCell: null, housing: null, nextInstallment: null, lastLine: '', followUp: null, primary: [], secondary: [], onWhats: noop, certificates: null,
  }));
  const text = html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;|\s+/g, ' ');
  assert.match(text, /الإجمالي: دفع 1,600 ج\.م \+ 1,096 ر\.س · باقي 200 ج\.م/);
  assert.doesNotMatch(text, /2,696/);
});
