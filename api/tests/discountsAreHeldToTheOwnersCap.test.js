'use strict';

// Live test, 17 Dec 2026: the countdown offer was saved at SAR 999 / USD 290 — 70% off, over the owner's 50% cap; a discount rule with no code read
// «undefined ج» on «مركز التسويق»; a 10% «كورس بعينه» rule never said which course; two coupon systems sat on one page unlabelled.
// The server now refuses a NEW value over the cap (a value already stored stays, flagged on the screens), and the screens read a rule one way.

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');
const { renderAdmin } = require('./_renderAdmin');
const { parseDiscountRules } = require('../lib/discountRulesInput');
const { offerContentError, percentError } = require('../lib/offerContentInput');

const rule = extra => ({ id: 'd1', type: 'course', targetId: 'c1', discountPercent: 10, promoCode: '', active: true, ...extra });

test('a discount rule over 50% is refused in Arabic; an old one over the cap stays while its percent is unchanged', () => {
  assert.match(parseDiscountRules([rule({ discountPercent: 70 })]).error.message, /أقصى نسبة خصم 50%/);
  assert.equal(parseDiscountRules([rule({ discountPercent: 50 })]).error, undefined);
  const stored = [rule({ discountPercent: 70 })];
  assert.equal(parseDiscountRules([rule({ discountPercent: 70, label: 'اسم' })], stored).error, undefined);
  assert.match(parseDiscountRules([rule({ discountPercent: 80 })], stored).error.message, /أقصى نسبة خصم/);
});

test('a rule on one course must name it; a code is checked and upper-cased; no code is an automatic discount', () => {
  assert.match(parseDiscountRules([rule({ targetId: '' })]).error.message, /اختار الكورس/);
  assert.equal(parseDiscountRules([rule({ promoCode: 'eid20' })]).value[0].promoCode, 'EID20');
  assert.match(parseDiscountRules([rule({ promoCode: 'a b' })]).error.message, /الكود/);
  assert.match(parseDiscountRules([rule({ id: 'a', promoCode: 'EID' }), rule({ id: 'b', promoCode: 'eid' })]).error.message, /متكرر/);
  assert.equal(parseDiscountRules([rule({ type: 'all_courses', targetId: '' })]).value.length, 1);
  assert.equal(parseDiscountRules('x').error.status, 400);
});

test('the site offers: a percent over the cap and a typed price under half the course are refused only when they change', async () => {
  assert.match(percentError({}, { 'home.offer.discountPercent': '70' }), /خصم العرض 70%/);
  assert.match(percentError({}, { 'popup.discountPercent': '60' }), /خصم البوب أب/);
  assert.equal(percentError({ 'home.offer.discountPercent': '70' }, { 'home.offer.discountPercent': '70', 'site.title': 'x' }), null);
  const catalog = async (courseId, currency) => ({ EGP: 10000, SAR: 3300, USD: 950 }[currency]);
  assert.match(await offerContentError({}, { 'offer.courseId': 'c1', 'offer.price.SAR': '999' }, catalog), /سعر العرض 999 SAR/);
  assert.equal(await offerContentError({}, { 'offer.courseId': 'c1', 'offer.price.SAR': '1650' }, catalog), null);
  // Already stored at 70% off: an unrelated save goes through.
  const before = { 'offer.courseId': 'c1', 'offer.price.SAR': '999', 'offer.price.USD': '290' };
  assert.equal(await offerContentError(before, { ...before, 'site.title': 'x' }, catalog), null);
  assert.equal(await offerContentError({}, { 'offer.price.SAR': '1' }, catalog), null, 'no course: nothing to compare with');
});

test('the routes hold the content and the rules to the cap, and the checkout never charges the typed offer below it', () => {
  const config = read('api/routes/config.js');
  assert.equal((config.match(/offerContentError\(existing, /g) || []).length, 2, 'PUT and PATCH of the content');
  assert.match(config, /parseDiscountRules\(req\.body, stored\)/);
  assert.match(read('api/lib/effectivePrice.js'), /Math\.max\(Math\.round\(offerPrice\), lowestPrice\(base\)\)/);
  const panel = read('admin/pages/dashboard/tabs/marketing-hub-sections/SiteOffersPanel.tsx');
  assert.match(panel, /offerPricesOverCap\(prices, selected\?\.price\)/);
  assert.match(panel, /المحفوظ فوق أقصى خصم/);
});

const view = renderAdmin('admin/lib/discountRuleView.ts');
test('a rule reads one way on both screens: never «undefined», the course named, automatic said so', { skip: !view && 'admin dependencies are not installed' }, () => {
  const { discountRuleValueLabel, discountRuleCode, discountRuleTarget, discountRuleOverCap, discountRuleActive } = view.module;
  const catalog = { courses: [{ id: 'c1', title: 'العلاج المعرفي' }] };
  assert.equal(discountRuleValueLabel(rule()), '10%');
  assert.equal(discountRuleValueLabel({ type: 'fixed' }), '—');
  assert.equal(discountRuleValueLabel({ type: 'fixed', value: 500 }), '500 ج');
  assert.equal(discountRuleCode(rule()), '');
  assert.equal(discountRuleCode({ code: 'x1' }), 'X1');
  assert.deepEqual(discountRuleTarget(rule(), catalog), { label: 'العلاج المعرفي', missing: false });
  assert.deepEqual(discountRuleTarget(rule({ targetId: '' }), catalog), { label: 'الكورس مش متحدد', missing: true });
  assert.equal(discountRuleTarget(rule({ targetId: 'gone' }), catalog).missing, true);
  assert.equal(discountRuleOverCap(rule({ discountPercent: 70 })), true);
  assert.equal(discountRuleActive({ isActive: true }), true);
  const hub = read('admin/pages/dashboard/tabs/MarketingHubTab.tsx');
  assert.doesNotMatch(hub, /\$\{d\.value\} ج/);
  assert.match(hub, /تلقائي — من غير كود/);
  assert.match(read('admin/pages/dashboard/tabs/courses/DiscountsView.tsx'), /النظام القديم/);
});

const offers = renderAdmin('shared/siteOffers.ts');
test('offerPricesOverCap names the currencies under half the course', { skip: !offers && 'admin dependencies are not installed' }, () => {
  const { offerPricesOverCap } = offers.module;
  assert.deepEqual(offerPricesOverCap({ SAR: '999', USD: '290', EGP: '' }, { EGP: 10000, SAR: 3300, USD: 950 }), ['SAR', 'USD']);
  assert.deepEqual(offerPricesOverCap({ SAR: '1650' }, { SAR: 3300 }), []);
  assert.deepEqual(offerPricesOverCap({ SAR: '1' }, null), []);
});
