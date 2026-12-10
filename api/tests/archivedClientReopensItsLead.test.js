'use strict';

// The reconcile check's CRITICAL «converted leads have a linked subscriber»
// on 28 September: three leads, and behind each one a client the owner had
// archived — two bookings made by mistake and a test. Archiving left the lead
// at converted, out of every sales list, with no customer behind it.

const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const path = require('path');
const { reopenLeadOfArchivedClient, reconvertLeadOfRestoredClient } = require('../lib/leadState');

// Just enough of the database for the two helpers and transitionLead.
function fakeDb({ lead, otherLiveClient = false, before = null }) {
  const timeline = [];
  const db = {
    async query(sql, params) {
      if (/FROM subscribers s JOIN leads l/.test(sql)) {
        const wantsConverted = /l\.status='converted'/.test(sql);
        const matches = wantsConverted ? lead.status === 'converted' && !otherLiveClient : lead.status !== 'converted';
        return [[matches ? { id: lead.id } : undefined]];
      }
      if (/FROM lead_timeline/.test(sql)) return [[before ? { status: before } : undefined]];
      // findLeadById: a hidden lead is found only when the caller asks for it (includeHidden), as in lib/leadRepository.js.
      if (/SELECT \* FROM leads/.test(sql)) return [[lead.hidden && /hidden=0/.test(sql) ? undefined : { ...lead }]];
      if (/SELECT id FROM subscribers/.test(sql)) return [[{ id: 'sub-1' }]];
      if (/UPDATE leads SET status=\?/.test(sql)) { lead.status = params[0]; return [{}]; }
      if (/INSERT INTO lead_timeline/.test(sql)) { timeline.push(JSON.parse(params[4])); return [{}]; }
      throw new Error(`unexpected query: ${sql}`);
    },
  };
  return { db, timeline };
}

test('archiving a client puts their lead back where it stood before converting', async () => {
  const lead = { id: 'lead-1', status: 'converted' };
  const { db, timeline } = fakeDb({ lead, before: 'archived' });
  await reopenLeadOfArchivedClient({ tenantId: 't1', subscriberId: 'sub-1', actor: 'owner@x', db });
  assert.equal(lead.status, 'archived');
  assert.deepEqual(timeline.map(row => [row.from, row.to, row.subscriberId]), [['converted', 'archived', 'sub-1']]);
});

test('with no record of the earlier status, the lead reopens as new', async () => {
  const lead = { id: 'lead-1', status: 'converted' };
  const { db } = fakeDb({ lead });
  await reopenLeadOfArchivedClient({ tenantId: 't1', subscriberId: 'sub-1', db });
  assert.equal(lead.status, 'new');
});

test('a lead still answered for by another live client stays converted', async () => {
  const lead = { id: 'lead-1', status: 'converted' };
  const { db, timeline } = fakeDb({ lead, otherLiveClient: true, before: 'new' });
  assert.equal(await reopenLeadOfArchivedClient({ tenantId: 't1', subscriberId: 'sub-1', db }), null);
  assert.equal(lead.status, 'converted');
  assert.equal(timeline.length, 0);
});

test('restoring the client converts the lead again', async () => {
  const lead = { id: 'lead-1', status: 'new' };
  const { db } = fakeDb({ lead });
  await reconvertLeadOfRestoredClient({ tenantId: 't1', subscriberId: 'sub-1', db });
  assert.equal(lead.status, 'converted');
});



// 10 Dec 2026, the owner: «لما بحاول امسح عميل وانا الادمن بيظهر الرساله دي تعذّر الحذف — ولا حاجة اتمسحت». The live log: «Lead not found» from transitionLead
// under archiveSubscriber. The client's lead was hidden (458 live clients' converted leads are): the lookup above found it, transitionLead looked for showing
// leads only, threw, and the whole removal rolled back.
test('archiving a client whose lead is hidden moves the lead instead of failing the delete', async () => {
  const lead = { id: 'lead-1', status: 'converted', hidden: 1 };
  const { db } = fakeDb({ lead, before: 'contacted' });
  await reopenLeadOfArchivedClient({ tenantId: 't1', subscriberId: 'sub-1', db });
  assert.equal(lead.status, 'contacted');
});

test('restoring a client whose lead is hidden converts it again', async () => {
  const lead = { id: 'lead-1', status: 'new', hidden: 1 };
  const { db } = fakeDb({ lead });
  await reconvertLeadOfRestoredClient({ tenantId: 't1', subscriberId: 'sub-1', db });
  assert.equal(lead.status, 'converted');
});
