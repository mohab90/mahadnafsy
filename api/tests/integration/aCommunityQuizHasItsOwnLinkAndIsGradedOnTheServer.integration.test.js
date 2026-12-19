'use strict';
/**
 * 18 Dec 2026, the owner: «في المجتمع محتاج اقدر اعمل اختبار تفاعلي … مجموعه من الاسئله واجابات … ويكون كل اختبار له لينك مختلف».
 *  - the team makes a quiz; each gets its own address, a second with the same title another one;
 *  - a draft is not on the site; published, the page has the questions and never which answer is right;
 *  - answers are graded on the server and kept; a quiz that asks for a name and number refuses an attempt without them;
 *  - a quiz with a question that has no right answer marked is refused, in Arabic; taken down, its address answers 404 and its attempts stay.
 * Real MariaDB. Runs only with DB_* (or TEST_DB_*).
 */
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
const skip = !ENABLED && 'no DB_* configured';
const { startApp, signInStaff, ensureTenant } = require('./support/http');

const T = 'tenant-quiz-it';
let pool; let app; let admin;
const QUESTIONS = [
  { id: 'q1', text: 'مين مؤسس التحليل النفسي؟', choices: [{ id: 'a', text: 'فرويد' }, { id: 'b', text: 'سكينر' }], correct: 'a', explain: 'سيجموند فرويد' },
  { id: 'q2', text: 'العلاج المعرفي السلوكي اختصاره؟', choices: [{ id: 'a', text: 'DBT' }, { id: 'b', text: 'CBT' }, { id: 'c', text: 'ACT' }], correct: 'b' },
];

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await ensureTenant(pool, T);
  app = await startApp(pool);
  admin = await signInStaff(pool, app, { tenantId: T, id: 'st-qz-admin', role: 'ADMIN', name: 'مديرة' });
});
after(async () => { if (!ENABLED) return; await app?.close(); await pool.end().catch(() => {}); });

test('a quiz gets its own link, is graded on the server, and never shows the right answers first', { skip }, async () => {
  const pub = (path, opts = {}) => app.call(opts.method || 'GET', path, { headers: { 'X-Tenant-Id': T }, body: opts.body });
  const draft = await app.call('POST', '/api/admin/community/quizzes', { session: admin, body: { title: 'Psychology basics', questions: QUESTIONS, status: 'DRAFT' } });
  assert.equal(draft.status, 200, JSON.stringify(draft.body));
  assert.equal(draft.body.slug, 'psychology-basics');
  assert.equal((await pub('/api/community/quizzes/psychology-basics')).status, 404, 'a draft is not on the site');

  const published = await app.call('POST', '/api/admin/community/quizzes', { session: admin, body: { id: draft.body.id, title: 'Psychology basics', questions: QUESTIONS, status: 'PUBLISHED', theme: 'rose' } });
  assert.equal(published.body.slug, 'psychology-basics', 'editing keeps its address');
  const second = await app.call('POST', '/api/admin/community/quizzes', { session: admin, body: { title: 'Psychology basics', questions: QUESTIONS, status: 'PUBLISHED', askContact: true } });
  assert.equal(second.body.slug, 'psychology-basics-2', 'another quiz, another address');

  const page = await pub('/api/community/quizzes/psychology-basics');
  assert.equal(page.status, 200);
  assert.equal(page.body.questions.length, 2);
  assert.ok(!JSON.stringify(page.body).includes('correct') && !JSON.stringify(page.body).includes('explain'), 'no right answer before sending');

  const graded = await pub('/api/community/quizzes/psychology-basics/attempts', { method: 'POST', body: { answers: { q1: 'a', q2: 'c' } } });
  assert.equal(graded.status, 200, JSON.stringify(graded.body));
  assert.deepEqual([graded.body.score, graded.body.total], [1, 2]);
  assert.deepEqual(graded.body.review.map(row => [row.right, row.correct]), [[true, 'a'], [false, 'b']]);
  assert.equal(graded.body.review[0].explain, 'سيجموند فرويد');

  const noContact = await pub('/api/community/quizzes/psychology-basics-2/attempts', { method: 'POST', body: { answers: { q1: 'a' } } });
  assert.equal(noContact.status, 400);
  assert.equal(noContact.body.error, 'اكتب اسمك');
  const withContact = await pub('/api/community/quizzes/psychology-basics-2/attempts', { method: 'POST', body: { name: 'منى', phone: '01012345678', answers: { q1: 'a', q2: 'b' } } });
  assert.equal(withContact.body.score, 2);

  const list = await app.call('GET', '/api/admin/community/quizzes', { session: admin });
  const first = list.body.find(row => row.slug === 'psychology-basics');
  assert.deepEqual([first.attempts, first.average], [1, 50]);
  const attempts = await app.call('GET', `/api/admin/community/quizzes/${second.body.id}/attempts`, { session: admin });
  assert.deepEqual(attempts.body.map(row => [row.name, row.score, row.total]), [['منى', 2, 2]]);

  const noRight = await app.call('POST', '/api/admin/community/quizzes', { session: admin, body: { title: 'x', questions: [{ text: 'س', choices: [{ text: '1' }, { text: '2' }] }] } });
  assert.equal(noRight.status, 400);
  assert.equal(noRight.body.error, 'حدد الإجابة الصح في السؤال رقم 1');

  assert.equal((await app.call('DELETE', `/api/admin/community/quizzes/${draft.body.id}`, { session: admin })).status, 200);
  assert.equal((await pub('/api/community/quizzes/psychology-basics')).status, 404);
  const [[kept]] = await pool.query('SELECT COUNT(*) n FROM community_quiz_attempts WHERE tenant_id=? AND quiz_id=?', [T, draft.body.id]);
  assert.equal(Number(kept.n), 1, 'its attempts stay');
});
