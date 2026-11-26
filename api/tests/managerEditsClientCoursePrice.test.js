'use strict';
/**
 * 26 Nov 2026, the owner: «زر تفاصيل الكورس وتعديل سعر الكورس منه خليه مفتوح عن حازم … واي حاجه مفتوحه عنده خلي صلاحيتها كامله».
 * The manager job changes a client's price, currency and course access from «تفاصيل الكورس» on the client screens he holds, without the
 * accounts; a branch manager or an online manager without the accounts still cannot.
 */
process.env.JWT_SECRET = process.env.JWT_SECRET || 'test-secret-for-manager-price-0123456789abcdef';
const test = require('node:test');
const assert = require('node:assert/strict');

const router = require('../routes/core/content');
const guardOf = (method, path) => {
  const layer = router.stack.find(item => item.route?.path === path && item.route.methods[method]);
  assert.ok(layer, path);
  return layer.route.stack.at(-2).handle;
};
const passes = async (guard, staffRecord) => new Promise(resolve => {
  const res = { statusCode: 200, status(code) { this.statusCode = code; return this; }, json() { resolve(false); return this; } };
  Promise.resolve(guard({ staffRecord, tenantId: 't', user: { uid: staffRecord.id }, isSuperAdmin: false, headers: {}, get: () => undefined }, res, () => resolve(true)))
    .catch(() => resolve(false));
});

const HAZEM = { id: 'hazem', role: 'MANAGER', permissions_json: JSON.stringify(['view_subscribers', 'manage_subscribers', 'view_leads']) };
const HAZEM_NO_CLIENTS = { id: 'hazem2', role: 'MANAGER', permissions_json: JSON.stringify(['view_leads']) };
const NASHWA = { id: 'nashwa', role: 'DAQQI_MANAGER', permissions_json: JSON.stringify(['view_subscribers', 'manage_subscribers', 'set_client_price']) };
const ONLINE = { id: 'online', role: 'ONLINE_MANAGER', permissions_json: JSON.stringify(['view_subscribers', 'manage_subscribers', 'set_client_price']) };

for (const [method, path] of [
  ['put', '/api/admin/subscribers/:id/item-money'],
  ['post', '/api/admin/subscribers/:id/currency'],
  ['put', '/api/admin/subscribers/:id/course-access/:enrollmentId'],
]) {
  test(`${method.toUpperCase()} ${path}: open to the manager who holds the clients, closed to the branch and online managers without the accounts`, async () => {
    const guard = guardOf(method, path);
    assert.equal(await passes(guard, HAZEM), true, 'Hazem');
    assert.equal(await passes(guard, HAZEM_NO_CLIENTS), false, 'a manager who does not hold the client screens');
    assert.equal(await passes(guard, NASHWA), false, 'the Dokki manager');
    assert.equal(await passes(guard, ONLINE), false, 'the online manager');
  });
}
