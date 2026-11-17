'use strict';

// 18 Nov 2026, the owner: «في سجل النظام محتاج شرح بالعربي الموظف عمل ايه ولو في تفاصيل اكتبها». The real lib/activitySentence.js over a fake database: each row becomes a sentence
// with the client and the course by name, the amount with its currency, the branch in Arabic — and never a request line, a field name or a code.

const test = require('node:test');
const assert = require('node:assert/strict');
const { explainRows } = require('../lib/activitySentence');

const db = {
  async query(sql, params) {
    if (/FROM payments/.test(sql)) return [[{ id: 'pay-1', subscriber_id: 'sub-1', amount: 1800, currency: 'EGP', course_id: 'c-9' }]];
    if (/FROM subscribers/.test(sql)) return [[{ id: 'sub-1', name: 'سارة أحمد' }]];
    if (/FROM courses/.test(sql)) return [[{ id: 'c-9', title: 'دبلومة الإرشاد' }]];
    return [[]];
  },
};

test('a payment correction reads as a sentence with the client, the course and the amount, and shows no code', async () => {
  const [row] = await explainRows(db, 't', [{
    actorName: 'ندى', entity: 'payments', action: 'update', label: 'تعديل دفعة',
    details: 'PATCH /api/admin/payments/pay-1\namount: 1800 · reason: خطأ في الكتابة · transactionId: COR-986990 · courseId: c-9',
  }]);
  assert.equal(row.sentence, 'ندى عدّل دفعة بمبلغ 1,800 ج للعميل سارة أحمد على كورس دبلومة الإرشاد');
  assert.deepEqual(row.facts.map(fact => fact.label), ['العميل', 'الكورس', 'المبلغ', 'السبب', 'رقم العملية']);
  assert.ok(row.facts.every(fact => fact.value !== 'c-9' && fact.value !== 'sub-1'), 'ids are replaced by names');
  assert.doesNotMatch(JSON.stringify([row.sentence, row.facts]),/PATCH|\/api\//);
});

test('a lead with a branch code shows the branch in Arabic; fields with no Arabic name are left out', async () => {
  const [row] = await explainRows(db, 't', [{
    actorName: 'منى', entity: 'leads', action: 'create', label: 'إضافة ليد',
    details: 'POST /api/admin/leads\nname: ليد جديد · phone: 01012345678 · source: manual · branch: DAQQI · customField: x',
  }]);
  assert.equal(row.sentence, 'منى أضاف ليد');
  const byLabel = Object.fromEntries(row.facts.map(fact => [fact.label, fact.value]));
  assert.equal(byLabel['الفرع'], 'فرع الدقي');
  assert.equal(byLabel['الاسم'], 'ليد جديد');
  assert.ok(!('customField' in byLabel));
});

test('a label that is already a sentence is kept after the name', async () => {
  const [row] = await explainRows(db, 't', [{ actorName: 'هبة', entity: 'refund_requests', action: 'refund_created', label: 'طلب استرداد بقيمة 500 EGP', details: null }]);
  assert.equal(row.sentence, 'هبة طلب استرداد بقيمة 500 EGP');
});

test('a label that only knew the request path says the part of the system, and a lead status shows in words', async () => {
  const [row] = await explainRows(db, 't', [{
    actorName: 'هبة', entity: 'crm', action: 'update', label: 'تعديل — crm/leads/lead-1/status', section: 'العملاء المحتملين',
    details: 'PATCH /api/admin/crm/leads/lead-1/status\nstatus: interested_followup',
  }]);
  assert.equal(row.sentence, 'هبة عدّل في العملاء المحتملين');
  assert.deepEqual(row.facts, [{ label: 'الحالة', value: 'مهتم — محتاج متابعة' }]);
});
