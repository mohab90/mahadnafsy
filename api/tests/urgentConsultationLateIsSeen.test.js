'use strict';
// An «عاجلة خلال 60 دقيقة» booked on 16 Dec 2026 still read «في الانتظار» the next day, with no alert, and an October one showed only under «الكل»
// (live dashboard test, 17 Dec). Now an open urgent request past its hour is first in «طلبات جديدة», marked late, and raises one notification.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const created = [];
require.cache[require.resolve('../lib/notification')] = {
  id: 'notification-stub', filename: 'notification-stub', loaded: true,
  exports: { createNotification: async (...args) => { created.push(args); } },
};
const { isOverdueUrgent, minutesLate, alertOverdueUrgentConsultations, OPEN_URGENT_SQL } = require('../lib/urgentConsultations');

const now = Date.parse('2026-12-17T10:00:00Z');

test('an open urgent request past its 60 minutes is late; a closed one, a normal one or a fresh one is not', () => {
  assert.equal(isOverdueUrgent({ source: 'site_express', status: 'pending', createdAt: '2026-12-16T09:00:00Z' }, now), true);
  assert.equal(isOverdueUrgent({ source: 'site_express', status: 'confirmed', createdAt: '2026-12-17T08:30:00Z' }, now), true);
  assert.equal(isOverdueUrgent({ source: 'site_express', status: 'pending', createdAt: '2026-12-17T09:30:00Z' }, now), false);
  assert.equal(isOverdueUrgent({ source: 'site_express', status: 'completed', createdAt: '2026-12-16T09:00:00Z' }, now), false);
  assert.equal(isOverdueUrgent({ source: 'site', status: 'pending', createdAt: '2026-12-16T09:00:00Z' }, now), false);
  assert.equal(minutesLate('2026-12-17T08:00:00Z', now), 60);
});

test('each late request is announced once, to the desk and to the administration, and never again', async () => {
  created.length = 0;
  const announced = new Set();
  const db = { async query(sql, params) {
    if (sql.includes('FROM consultations c')) {
      assert.match(sql, /c\.source='site_express'/);
      return [[{ id: 'cons_16', client_name: 'عميل تجربة', client_phone: '010', status: 'PENDING', created_at: '2026-12-16T09:00:00Z', paid_at: null }]];
    }
    const id = /urgentConsultationId":"(.+)"%$/.exec(params[1])?.[1]?.replace(/\\(.)/g, '$1');
    return [[announced.has(id) ? { id: 'n1' } : undefined]];
  } };
  assert.deepEqual(await alertOverdueUrgentConsultations(db, 't1', { now }), ['cons_16']);
  assert.deepEqual(created.map(call => call[0]), ['consultation', 'alert']);
  assert.match(created[0][1], /استشارة عاجلة متأخرة/);
  assert.match(created[0][2], /في الانتظار/);
  assert.equal(created[0][3].urgentConsultationId, 'cons_16');
  announced.add('cons_16');
  assert.deepEqual(await alertOverdueUrgentConsultations(db, 't1', { now }), []);
  assert.equal(created.length, 2);
});

test('the list puts open urgent requests in «طلبات جديدة» and keeps them out of «القادمة» once their time passed', () => {
  const route = fs.readFileSync(path.join(__dirname, '..', 'routes', 'core', 'staffacct.js'), 'utf8');
  assert.match(route, /c\.status = 'PENDING' OR \$\{OPEN_URGENT_SQL\}/);
  assert.match(route, /overdueUrgent/);
  assert.match(OPEN_URGENT_SQL, /'PENDING','CONFIRMED','SCHEDULED'/);
  const tab = fs.readFileSync(path.join(__dirname, '..', '..', 'admin', 'pages', 'dashboard', 'tabs', 'consultations', 'ConsultationBookingsTab.tsx'), 'utf8');
  assert.match(tab, /AutoConfirmOffWarning/);
  assert.match(tab, /overdueUrgent/);
  const settings = fs.readFileSync(path.join(__dirname, '..', '..', 'admin', 'pages', 'dashboard', 'tabs', 'consultations', 'ConsultationSettingsTab.tsx'), 'utf8');
  assert.match(settings, /AutoConfirmOffWarning/);
});
