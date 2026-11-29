'use strict';

// 29 Nov 2026, the owner: the administration's notifications were useless — «متابعات» that belong to the reps, «رسالة جديدة», a WhatsApp channel
// «مقفولة» that was not. One list says what reaches the owner and the admin, for the bell and for the phone.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { visibleBroadcastTypes, ADMINISTRATION_TYPES, isAdministration } = require('../lib/notificationAudience');

const read = rel => fs.readFileSync(path.join(__dirname, '..', rel), 'utf8');

test('the owner and the admin are told of money, requests and failures, and of nothing a rep works on', () => {
  for (const role of ['admin', 'manager']) {
    const types = visibleBroadcastTypes({ role });
    for (const wanted of ['payment', 'refund', 'hr', 'payroll', 'ticket', 'escalation_critical', 'installment_late', 'system', 'alert', 'delivery_failed']) {
      assert.ok(types.includes(wanted), `${role} must hear of ${wanted}`);
    }
    for (const routine of ['info', 'followup', 'followup_team', 'lead', 'whatsapp', 'messenger', 'inbox', 'sales', 'subscriber', 'consultation', 'certificate', 'community', 'reminder']) {
      assert.ok(!types.includes(routine), `${role} must not hear of ${routine}`);
    }
  }
  assert.deepEqual(visibleBroadcastTypes({ role: 'admin' }), [...ADMINISTRATION_TYPES]);
});

test('the managers who run the teams keep the follow-ups and the messages', () => {
  assert.equal(isAdministration({ role: 'online_manager' }), false);
  const types = visibleBroadcastTypes({ role: 'online_manager' });
  assert.ok(types.includes('followup_team'));
  assert.ok(types.includes('inbox'));
});

test('the bell and the phone both read the same list for the administration', () => {
  const route = read('routes/notifications.js');
  assert.ok(route.includes('if (req.isSuperAdmin || isAdministration(req.staffRecord))'));
  assert.ok(route.includes('n.type IN (${ADMINISTRATION_TYPES.map'), 'the bell filters on the list');
  assert.ok(read('lib/staffPush.js').includes('return ADMINISTRATION_TYPES.includes(type)'), 'the phone filters on the list');
});
