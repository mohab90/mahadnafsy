'use strict';
// /join-us and /join, the public job forms (routes/public.js POST /api/join-us), after the live test of 17 Dec 2026 and the owner's word of
// 18 Dec 2026:
//  - «مش لاقي وظيفتي، سجّلني في قاعدة المتقدمين» stays, is sent, and lands on «طلبات انضمام الموظفين» like any other application (its value
//    was "" on a required select, so the browser never sent it);
//  - a number no one can be reached on («+20 999 …», «+999 …») and a placeholder address («…@example.com») are refused at the door;
//  - a branch not open yet (Tagamoa) is not one to apply to;
//  - a posting is for its own branch: a Tanta job with the Dokki branch is refused.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const { install, run } = require('./_routeHarness');

const h = install();
// The rate limits have their own tests; here every form is sent as often as a test needs.
const limits = require('../middleware/rateLimits');
for (const [name, value] of Object.entries(limits)) if (typeof value === 'function' && /Limiter$/.test(name)) limits[name] = (_req, _res, next) => next();
const created = [];
require('../routes/hr/talent').createJoinApplication = async data => { created.push(data); return { id: data.id, applicantId: 'app-1' }; };
require('../lib/lifecycle').trigger = async () => {};
require('../lib/notification').createNotification = async () => {};
const router = require('../routes/public');
const joinApplication = require('../lib/joinApplication');
after(() => setTimeout(() => process.exit(), 300).unref());

const JOBS = {
  'job-tanta': { id: 'job-tanta', branch: 'tanta_admin' },
  'job-dokki': { id: 'job-dokki', branch: 'DAQQI' },
  'job-any': { id: 'job-any', branch: null },
};
test.beforeEach(() => {
  h.calls.length = 0; created.length = 0;
  h.state.answer = (sql, params) => {
    if (/FROM job_postings WHERE id=\?/.test(sql)) return JOBS[params[0]] ? [JOBS[params[0]]] : [];
    return undefined;
  };
});

const base = { name: 'منى أحمد', email: 'mona.ahmed@gmail.com', phone: '01012345678', form: 'staff', type: 'employee', branch: 'daqqi', specialty: 'خدمة عملاء' };
const apply = body => run(router, 'POST', '/api/join-us', { body: { ...base, ...body }, harness: h });

test('«مش لاقي وظيفتي» is sent and filed in the talent pool, with a specialty that says so', async () => {
  const res = await apply({ jobId: joinApplication.GENERAL_POOL_CHOICE, specialty: '' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(created.length, 1);
  assert.equal(created[0].job_id, null, 'no posting: createJoinApplication puts it on the talent-pool job');
  assert.equal(created[0].specialty, joinApplication.GENERAL_POOL_SPECIALTY);
  assert.equal(created[0].source_form, 'staff', 'on «طلبات انضمام الموظفين»');
  assert.equal(created[0].type, 'EMPLOYEE');
  // What the applicant typed as the job they look for is kept.
  await apply({ jobId: 'general-pool', specialty: 'محاسب' });
  assert.equal(created[1].specialty, 'محاسب');
  // A page cached from before `form` still files it as an employee's.
  await apply({ jobId: 'general-pool', specialty: '', form: undefined, type: undefined });
  assert.equal(created[2].type, 'EMPLOYEE');
});

test('a number no one can be reached on and a placeholder address are refused', async () => {
  for (const phone of ['+20 999 000 0002', '+999 123 456 789', '23456', '01000000000']) {
    const res = await apply({ jobId: 'job-dokki', phone });
    assert.equal(res.status, 400, phone);
    assert.equal(res.body.code, 'PHONE_INVALID', phone);
  }
  for (const email of ['name@example.com', 'a@example.org', 'x@site.test', 'no-at-sign.com', 'a@b', 'a@gmail.c']) {
    const res = await apply({ jobId: 'job-dokki', email });
    assert.equal(res.status, 400, email);
  }
  assert.equal((await apply({ jobId: 'job-dokki', email: 'name@example.com' })).body.code, 'EMAIL_PLACEHOLDER');
  assert.equal(created.length, 0);
  // Real numbers, foreign ones too, are taken.
  for (const phone of ['+201012345678', '00201012345678', '1012345678', '+966512345678', '+44 7911 123456', '+1 415 555 2671']) {
    const res = await apply({ jobId: 'job-dokki', phone });
    assert.equal(res.status, 200, `${phone}: ${JSON.stringify(res.body)}`);
  }
});

test('Tagamoa, under preparation, is not a branch to apply to', async () => {
  const res = await apply({ jobId: 'job-any', branch: 'tagamoa' });
  assert.equal(res.status, 400);
  assert.equal(res.body.code, 'BRANCH_NOT_OPEN');
  assert.equal(created.length, 0);
});

test('a posting takes its own branch only, and an application with no branch takes the posting\'s', async () => {
  const wrong = await apply({ jobId: 'job-tanta', branch: 'daqqi' });
  assert.equal(wrong.status, 400);
  assert.equal(wrong.body.code, 'BRANCH_NOT_JOB_BRANCH');
  assert.equal((await apply({ jobId: 'job-tanta', branch: 'tanta_admin' })).status, 200);
  assert.equal((await apply({ jobId: 'job-dokki', branch: 'DAQQI' })).status, 200);
  assert.equal((await apply({ jobId: 'job-any', branch: 'online_egypt' })).status, 200);
  assert.equal((await apply({ jobId: 'job-tanta', branch: '' })).status, 200);
  assert.equal(created.at(-1).branch, 'tanta_admin');
});

test('the branch rule compares any spelling of a branch', () => {
  assert.equal(joinApplication.branchFitsJob('daqqi', 'DAQQI'), true);
  assert.equal(joinApplication.branchFitsJob('online-egypt', 'ONLINE_EGYPT'), true);
  assert.equal(joinApplication.branchFitsJob('daqqi', 'tanta_admin'), false);
  assert.equal(joinApplication.branchFitsJob('', 'tanta_admin'), true);
  assert.equal(joinApplication.branchFitsJob('daqqi', null), true);
});

test('the page sends the value the server reads as the talent pool, and the option stays on the page', () => {
  const page = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', '..', 'client', 'pages', 'JoinStaff.tsx'), 'utf8');
  assert.match(page, new RegExp(`const GENERAL_POOL = '${joinApplication.GENERAL_POOL_CHOICE}';`));
  assert.match(page, /<option value=\{GENERAL_POOL\}>— مش لاقي وظيفتي، سجّلني في قاعدة المتقدمين —<\/option>/);
  assert.doesNotMatch(page, /<option value="">— مش لاقي وظيفتي/);
});
