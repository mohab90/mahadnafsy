'use strict';
// 3 Dec 2026, the owner: «مساعد ذكاء اصطناعي اقدر اخليه يكتب محتوى يعمل نشر من نفسه في اوقات معينه ,, يكتب سلسلة من المنشورات علي الصفحه».
// lib/socialSeries.js gives the writer the institute's published courses with their pound prices and the Dokki rounds only (Tagamoa is stopped), asks for
// the number of posts wanted, and reads the posts out of whatever the model wrapped them in.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');

for (const key of ['HOST', 'PORT', 'USER', 'PASSWORD', 'NAME']) {
  if (process.env[`TEST_DB_${key}`]) process.env[`DB_${key}`] = process.env[`TEST_DB_${key}`];
}
const ENABLED = !!(process.env.DB_USER && process.env.DB_NAME);
process.env.JWT_SECRET = process.env.JWT_SECRET || 'integration-test-jwt-secret-0123456789';
const skip = !ENABLED && 'no DB_* configured';
const T = 'tenant-ai-series-it';
let pool;

async function clean() {
  for (const t of ['daqqi_rounds', 'courses']) await pool.query(`DELETE FROM ${t} WHERE tenant_id=?`, [T]).catch(() => {});
}

before(async () => {
  if (!ENABLED) return;
  ({ pool } = require('../../lib/db'));
  await clean();
  await pool.query(`INSERT INTO courses (id, tenant_id, title, description, short_description, instructor, thumbnail, category, type, price_egp, is_published) VALUES
    ('as-c1', ?, 'دبلومة الإرشاد النفسي', '', 'إرشاد فردي وأسري', 'د. سارة', '', 'GENERAL', 'RECORDED', 4500, 1),
    ('as-c2', ?, 'كورس مخفي', '', '', '', '', 'GENERAL', 'RECORDED', 999, 0)`, [T, T]);
  await pool.query(`INSERT INTO daqqi_rounds (id, tenant_id, code, course_id, branch, day_of_week, time_slot, start_date, status, instructor_name, reception_name) VALUES
    ('as-r1', ?, 'D-1', 'as-c1', 'DAQQI', 'SATURDAY', 'EVENING', DATE_ADD(CURDATE(), INTERVAL 10 DAY), 'NEW', 'د. سارة', 'استقبال'),
    ('as-r2', ?, 'T-1', 'as-c1', 'TAGAMOA', 'SUNDAY', 'EVENING', DATE_ADD(CURDATE(), INTERVAL 10 DAY), 'NEW', 'د. سارة', 'استقبال')`, [T, T]).catch(error => console.log('# rounds not seeded:', error.message));
});
after(async () => { if (ENABLED) { await clean(); await pool.end(); } });

test('the writer is given the real published courses and Dokki only, and its posts are read out of a fenced answer', { skip }, async () => {
  const { writeSocialSeries } = require('../../lib/socialSeries');
  let asked = null;
  const fake = async (_config, payload) => {
    asked = payload;
    return 'أكيد! دي السلسلة:\n```json\n{"posts":[{"title":"القلق","message":"القلق مش ضعف، القلق رسالة من جسمك… #علم_النفس"},{"title":"الإرشاد","message":"دبلومة الإرشاد النفسي بـ 4500 جنيه، احجز من الموقع #إرشاد"},{"title":"زيادة","message":"منشور تالت زيادة عن المطلوب ومش المفروض يرجع"}]}\n```';
  };
  const { posts } = await writeSocialSeries(pool, { tenantId: T, brief: 'سلسلة عن القلق', count: 2 }, fake);
  assert.equal(posts.length, 2, 'no more than were asked for');
  assert.equal(posts[0].title, 'القلق');
  const prompt = asked.messages[0].content;
  assert.match(prompt, /دبلومة الإرشاد النفسي/);
  assert.match(prompt, /4500/);
  assert.doesNotMatch(prompt, /كورس مخفي/, 'an unpublished course is not offered');
  assert.doesNotMatch(prompt, /TAGAMOA|التجمع"/, 'the stopped branch is not offered');
  assert.match(prompt, /السبت/, 'the Dokki round is offered');
  assert.doesNotMatch(prompt, /الأحد/, 'the Tagamoa round is not');
  assert.match(asked.systemPrompt, /متخترعش كورس ولا سعر/);
});

test('an answer that holds no posts is said as such', { skip }, async () => {
  const { writeSocialSeries, readPosts } = require('../../lib/socialSeries');
  const { posts, emptyReason } = await writeSocialSeries(pool, { tenantId: T, brief: 'x', count: 3 }, async () => 'معلش مش هقدر');
  assert.deepEqual(posts, []);
  assert.equal(emptyReason, 'UNREADABLE');
  assert.deepEqual(readPosts('["نص منشور طويل كفاية عشان يتقبل كمنشور"]').map(post => post.message), ['نص منشور طويل كفاية عشان يتقبل كمنشور']);
});
