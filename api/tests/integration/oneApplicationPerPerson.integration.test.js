'use strict';
/**
 * «يمنع تكرار حتي تقديمات موظف» (the owner, 13 Dec 2026): one person, one application to one opening, on a real MariaDB.
 * The same person is the same number however it is typed, or the same email in any case; a rejected application does not block a
 * new one; another opening is another application. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-one-applicant-it';
const HR = { id: 'oap-hr', name: 'HR', role: 'HR', permissions_json: JSON.stringify(['view_hr', 'manage_hr']) };
let pool; let publicRouter; let recruiting;

const mockRes = () => ({ statusCode: 200, body: null, status(code) { this.statusCode = code; return this; }, json(payload) { this.body = payload; return this; }, set() { return this; } });

async function submit(body) {
  const layer = publicRouter.stack.find(item => item.route?.path === '/api/join-us' && item.route.methods.post);
  const res = mockRes();
  await layer.route.stack.at(-1).handle({ body, params: {}, query: {}, headers: {}, tenantId: T, ip: '127.0.0.1', get: () => undefined }, res);
  return res;
}
async function addApplicant(jobId, body) {
  const layer = recruiting.stack.find(item => item.route?.path === '/api/admin/hr/jobs/:jobId/applicants' && item.route.methods.post);
  const res = mockRes();
  const req = { params: { jobId }, body, query: {}, headers: {}, tenantId: T, user: { uid: 'u', email: 'hr@mahad-it.com' }, staffRecord: HR, isSuperAdmin: true, ip: '127.0.0.1', get: () => undefined };
  for (const handle of layer.route.stack.map(entry => entry.handle).filter(fn => !['requireAuth', 'requireAdminOrStaff'].includes(fn.name))) {
    let advanced = false;
    await handle(req, res, () => { advanced = true; });
    if (!advanced) break;
  }
  return res;
}
const count = async (table, where = '1=1', params = []) => (await pool.query(`SELECT COUNT(*) n FROM ${table} WHERE tenant_id=? AND ${where}`, [T, ...params]))[0][0].n;
const staffForm = (extra = {}) => ({ name: 'أحمد', email: 'ahmed@mahad-it.com', phone: '01011112222', specialty: 'استقبال', form: 'staff', type: 'employee', ...extra });

async function clean() {
  await pool.query('UPDATE join_us_applications SET converted_applicant_id=NULL WHERE tenant_id=?', [T]).catch(() => {});
  for (const table of ['recruitment_notes', 'join_us_applications', 'job_applicants', 'job_postings', 'notifications', 'message_outbox', 'audit_logs', 'audit_events', 'audit_chain_heads']) {
    await pool.query(`DELETE FROM ${table} WHERE tenant_id=?`, [T]).catch(() => {});
  }
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  publicRouter = require('../../routes/public');
  recruiting = require('../../routes/hr/recruiting');
  await pool.query(
    `INSERT INTO job_postings (id, tenant_id, title, employment_type, status, branch) VALUES
       ('oap-job-a', ?, 'استقبال', 'full_time', 'open', 'DAQQI'),
       ('oap-job-b', ?, 'سكرتارية', 'full_time', 'open', 'DAQQI')`, [T, T]);
});
after(async () => {
  if (!ENABLED) return;
  await clean();
  await pool.end();
});

test('the same person applying twice to one job is refused, however the number is written', { skip }, async () => {
  const first = await submit(staffForm({ jobId: 'oap-job-a' }));
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  const again = await submit(staffForm({ jobId: 'oap-job-a', phone: '+20 101 111 2222', email: 'other@mahad-it.com' }));
  assert.equal(again.statusCode, 409, JSON.stringify(again.body));
  assert.equal(again.body.code, 'ALREADY_APPLIED');
  assert.match(again.body.error, /قدّمت على الوظيفة دي قبل كده/);
  const byEmail = await submit(staffForm({ jobId: 'oap-job-a', phone: '01099998888', email: 'AHMED@Mahad-IT.com' }));
  assert.equal(byEmail.statusCode, 409, 'the same email in another case is the same person');
  assert.equal(await count('join_us_applications'), 1);
  assert.equal(await count('job_applicants', 'job_id=?', ['oap-job-a']), 1);
});

test('another job is another application, and the website pool keeps lecturers and staff apart', { skip }, async () => {
  const other = await submit(staffForm({ jobId: 'oap-job-b' }));
  assert.equal(other.statusCode, 200, JSON.stringify(other.body));
  const pool1 = await submit(staffForm({ name: 'سارة', phone: '01022223333', email: 'sara@mahad-it.com' }));
  assert.equal(pool1.statusCode, 200, JSON.stringify(pool1.body));
  const pool2 = await submit(staffForm({ name: 'سارة', phone: '01022223333', email: 'sara@mahad-it.com' }));
  assert.equal(pool2.statusCode, 409, 'the same staff application to the talent pool, twice');
  const lecturer = await submit({ name: 'سارة', phone: '01022223333', email: 'sara@mahad-it.com', specialty: 'علاج معرفي', form: 'teaching', type: 'instructor', lecturedBefore: 'yes', sessionsBefore: 'no' });
  assert.equal(lecturer.statusCode, 200, `lecturing is another opening: ${JSON.stringify(lecturer.body)}`);
});

test('a rejected application does not stop the person applying again', { skip }, async () => {
  const first = await submit(staffForm({ name: 'منى', phone: '01033334444', email: 'mona@mahad-it.com', jobId: 'oap-job-a' }));
  assert.equal(first.statusCode, 200, JSON.stringify(first.body));
  await pool.query("UPDATE join_us_applications SET status='REJECTED' WHERE id=? AND tenant_id=?", [first.body.id, T]);
  await pool.query("UPDATE job_applicants SET stage='rejected' WHERE id=? AND tenant_id=?", [first.body.applicantId, T]);
  const again = await submit(staffForm({ name: 'منى', phone: '01033334444', email: 'mona@mahad-it.com', jobId: 'oap-job-a' }));
  assert.equal(again.statusCode, 200, JSON.stringify(again.body));
});

test('two presses of «قدّم» at the same moment leave one application', { skip }, async () => {
  const body = staffForm({ name: 'كريم', phone: '01044445555', email: 'karim@mahad-it.com', jobId: 'oap-job-a' });
  const results = await Promise.all([submit(body), submit({ ...body }), submit({ ...body })]);
  assert.deepEqual(results.map(r => r.statusCode).sort(), [200, 409, 409]);
  assert.equal(await count('job_applicants', "REGEXP_REPLACE(phone,'[^0-9]','')='01044445555'"), 1);
});

test('HR adding the same person to the same job by hand is refused too', { skip }, async () => {
  const added = await addApplicant('oap-job-b', { name: 'هالة', phone: '01055556666', email: 'hala@mahad-it.com' });
  assert.equal(added.statusCode, 200, JSON.stringify(added.body));
  const again = await addApplicant('oap-job-b', { name: 'هالة', phone: '1055556666' });
  assert.equal(again.statusCode, 409, JSON.stringify(again.body));
  assert.equal(again.body.code, 'ALREADY_APPLIED');
  assert.equal(again.body.applicantId, added.body.id);
  const fromSite = await submit(staffForm({ name: 'هالة', phone: '01055556666', email: 'hala@mahad-it.com', jobId: 'oap-job-b' }));
  assert.equal(fromSite.statusCode, 409, 'the website sees the applicant HR added');
});

