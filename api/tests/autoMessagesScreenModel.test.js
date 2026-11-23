'use strict';
/**
 * «الإرسال التلقائي» (messaging/autoSenders/autoMessagesModel.ts): a new message starts from its trigger's built-in wording, a copy is switched off, the
 * preview fills the sample data, and a list that cannot work is stopped with the sentence that says why before it is sent to the server. The campaign
 * composer's «يتبعت من» follows the server's rule: Dokki's number for Dokki's branch, customer service's otherwise, and never an employee's number.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');

const model = bundle('admin/pages/dashboard/tabs/messaging/autoSenders/autoMessagesModel.ts');
const campaigns = bundle('admin/pages/dashboard/tabs/messaging/campaigns/campaignModel.ts');
const skip = !model && 'admin dependencies are not installed here';

const catalog = {
  live_announce: { label: 'إعلان لايف', hint: '', variants: [{ key: 'main', label: 'الرسالة', placeholders: ['الاسم', 'اللايف'], text: 'أهلاً {الاسم} في {اللايف}' }] },
};
const senders = messages => ({ version: 2, customerServiceChannelId: 'cs', dokkiChannelId: 'dk', messages });

test('a new message holds the trigger\'s wording and is on; a copy is a new message, switched off', { skip }, () => {
  const made = model.newMessage('live_announce', catalog);
  assert.deepEqual([made.trigger, made.enabled, made.audience, made.sender, made.templates.map(item => item.text)], ['live_announce', true, 'all', 'branch', ['أهلاً {الاسم} في {اللايف}']]);
  const copy = model.duplicateMessage(made);
  assert.notEqual(copy.id, made.id);
  assert.notEqual(copy.templates[0].id, made.templates[0].id);
  assert.equal(copy.enabled, false);
  assert.match(copy.name, /نسخة/);
});

test('the preview fills the sample data and leaves an unknown placeholder as written', { skip }, () => {
  assert.equal(model.preview('أهلاً {الاسم} {مجهول}', { 'الاسم': 'أحمد' }), 'أهلاً أحمد {مجهول}');
  assert.deepEqual(model.unknownPlaceholders('{الاسم} {الرابط}', ['الاسم']), ['الرابط']);
});

test('a list with no name, an empty template, a placeholder the trigger lacks, or a number not chosen is stopped with a sentence', { skip }, () => {
  const good = model.newMessage('live_announce', catalog);
  assert.equal(model.problemWith(senders([good]), catalog), null);
  assert.match(model.problemWith(senders([{ ...good, name: ' ' }]), catalog), /اسم/);
  assert.match(model.problemWith(senders([{ ...good, templates: [{ ...good.templates[0], text: '  ' }] }]), catalog), /نص القالب/);
  assert.match(model.problemWith(senders([{ ...good, templates: [{ ...good.templates[0], text: 'مرحبا {الرابط}' }] }]), catalog), /\{الرابط\}/);
  assert.match(model.problemWith({ ...senders([{ ...good, sender: 'dokki' }]), dokkiChannelId: null }, catalog), /رقم الدقي/);
  assert.match(model.problemWith({ ...senders([{ ...good, sender: 'customerService' }]), customerServiceChannelId: null }, catalog), /رقم خدمة العملاء/);
});

test('a number can send only when it is switched on and connected', { skip }, () => {
  assert.equal(model.channelReady({ isActive: true, status: 'connected' }), true);
  assert.equal(model.channelReady({ isActive: true, status: 'disconnected' }), false);
  assert.equal(model.channelReady(undefined), false);
});

test('the campaign\'s sender: a company number only; «تلقائي» is Dokki\'s for Dokki\'s branch and customer service\'s otherwise', { skip: skip || !campaigns }, () => {
  const both = { customerServiceChannelId: 'cs', dokkiChannelId: 'dk' };
  assert.equal(campaigns.defaultChannelId('branch-daqqi', both), 'dk');
  assert.equal(campaigns.defaultChannelId('branch-online-egypt', both), 'cs');
  assert.equal(campaigns.defaultChannelId('', both), 'cs');
  assert.equal(campaigns.defaultChannelId('branch-daqqi', null), null);
  const channels = [
    { id: 'a', isConnected: true, is_active: 1, owner_staff_id: null }, { id: 'rep', isConnected: true, is_active: 1, owner_staff_id: 'st-1' },
    { id: 'off', isConnected: false, is_active: 1, owner_staff_id: null },
  ];
  assert.deepEqual(campaigns.connectedChannelsOf(channels).map(item => item.id), ['a'], 'an employee\'s own number is never offered');
  assert.equal(campaigns.senderOptionLabel({ id: 'dk', label: 'واتساب الدقي', display_number: '0100' }, both), 'رقم الدقي — واتساب الدقي (0100)');
  const request = campaigns.campaignRequest({ ...campaigns.NEW_DRAFT, name: 'x', mode: 'text', messageTemplate: 'y', branchId: 'branch-daqqi' });
  assert.equal(request.payload.audienceFilter.branchId, 'branch-daqqi');
  assert.equal(request.payload.channelId, null, 'left to the server\'s rule by audience');
});
