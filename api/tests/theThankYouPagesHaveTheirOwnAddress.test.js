'use strict';
// 18 Dec 2026, the owner: «لما عميل يسجل بياناته يتنقل لصفحه تانيه بلينك تانيه اسمه صفحه الشكر والشكر للتسجيل غير صفحه الشكر عند الدفع … عشان نقدر نحط بيكسل
// جوجل وميتا في صفحه الشكر سواء للتسجيل او للدفع والاشتراك». A registration ends on /thank-you, a paid card on /thank-you/payment, a subscription sent to pay
// by transfer on /thank-you/subscription — and a declined or unconfirmed card on none of them, so no ad counts it as paid.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const read = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');

test('each thank-you page has its own route', () => {
  const app = read('client/App.tsx');
  assert.match(app, /<Route path="\/thank-you" element=\{lazyPage\(<ThankYou \/>\)\} \/>/);
  assert.match(app, /<Route path="\/thank-you\/payment" element=\{lazyPage\(<PaymentSuccess \/>\)\} \/>/);
  assert.match(app, /<Route path="\/thank-you\/subscription" element=\{lazyPage\(<PaymentSuccess \/>\)\} \/>/);
  assert.match(app, /<Route path="\/success" element=\{lazyPage\(<PaymentSuccess \/>\)\} \/>/, 'Paymob still returns to /success');
});

test('every registration form goes on to /thank-you, the enrolment one through it to its checkout', () => {
  const context = read('client/context/SiteDataContext.tsx');
  const lead = context.slice(context.indexOf('const addPublicLead'), context.indexOf('} catch (error) {', context.indexOf('const addPublicLead')));
  assert.match(lead, /submitRegistration[\s\S]*trackLead[\s\S]*goToRegistrationThankYou/, 'after the lead is saved, never before');
  const enrol = read('client/pages/Enrollment.tsx');
  assert.match(enrol, /goToRegistrationThankYou\(\{ source: 'صفحة التسجيل في البرامج', next: `\/checkout\?type=/);
  assert.doesNotMatch(enrol, /window\.location\.assign\(\s*`\/checkout/);
});

test('only a card the callback marked paid is /thank-you/payment; a transfer is /thank-you/subscription; a declined card stays', () => {
  const page = read('client/pages/PaymentSuccess.tsx');
  assert.match(page, /const thanksAt = outcome === 'card' && tracked\.state === 'paid' \? THANK_YOU_PATHS\.payment : outcome === 'transfer' \? THANK_YOU_PATHS\.subscription : '';/);
  const lib = read('client/lib/thankYou.ts');
  assert.match(lib, /registration: '\/thank-you', payment: '\/thank-you\/payment', subscription: '\/thank-you\/subscription'/);
  // The onward link stays on this site.
  assert.match(lib, /value\.startsWith\('\/'\) && !value\.startsWith\('\/\/'\)/);
});
