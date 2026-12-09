'use strict';
// 9 Dec 2026, the owner: show the price in search results — pounds in Egypt, riyals in Saudi Arabia, dollars for everybody else.
const test = require('node:test');
const assert = require('node:assert/strict');
const seo = require('../lib/seoPages');

const prices = { EGP: { price: 4400 }, SAR: { price: 799 }, USD: { price: 99 } };

test('a course page offers the three prices, each for its region', () => {
  const offers = seo.offersOf(prices, 'https://x.test/c/a');
  assert.deepEqual(offers.map(o => [o.priceCurrency, o.price, o.eligibleRegion || null, o.ineligibleRegion || null]),
    [['EGP', 4400, 'EG', null], ['SAR', 799, 'SA', null], ['USD', 99, null, ['EG', 'SA']]]);
  const page = seo.coursePage({ id: 'a', slug: 'a', title: 'كورس', prices }, 'https://x.test');
  assert.match(page.jsonLd, /"priceCurrency":"SAR"/);
  assert.match(seo.bundlePage({ id: 'b', title: 'مسار', prices }, 'https://x.test').jsonLd, /"priceCurrency":"USD"/);
});

test('an item with no price offers none', () => {
  assert.deepEqual(seo.offersOf(null, 'u'), []);
  assert.doesNotMatch(seo.coursePage({ id: 'a', title: 'كورس' }, 'https://x.test').jsonLd, /offers/);
});
