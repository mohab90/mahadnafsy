'use strict';

// Interactive quizzes in the community (18 Dec 2026, the owner: «في المجتمع محتاج اقدر اعمل اختبار تفاعلي … ويكون كل اختبار له لينك مختلف»). The team makes a
// quiz (questions, choices, the right one, why), publishes it, and shares its own address: /community/quiz/<slug>. A visitor answers; the server grades it
// and keeps the attempt. The rules of a quiz are lib/communityQuiz.js.

const express = require('express');
const logger = require('../lib/logger');
const { uuidv4 } = require('../lib/id');
const { pool } = require('../lib/db');
const { optionalAuth, requireAuth, requireAdminOrStaff, requirePermission } = require('../middleware/auth');
const { publicLimiter, quizAttemptLimiter } = require('../middleware/rateLimits');
const { normalizeQuiz, publicQuiz, gradeAnswers, parseQuestions } = require('../lib/communityQuiz');
const { activityIdentity } = require('../lib/activityIdentity');
const { toIdentity } = require('../lib/phoneNumber');
const { resolveSubscriberRow } = require('../lib/subscriberIdentity');

const router = express.Router();

const slugify = text => String(text || '').normalize('NFKD').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80);
const fail = (res, error, where) => {
  if (error.status) return res.status(error.status).json({ error: error.message });
  if (error.code === 'ER_DUP_ENTRY') return res.status(409).json({ error: 'الرابط ده مستخدم لاختبار تاني — اختار رابط غيره' });
  logger.error(`[community-quiz] ${where}`, error.message);
  return res.status(500).json({ error: 'Internal server error' });
};

async function freeSlug(tenantId, base, ownId) {
  const [rows] = await pool.query('SELECT slug FROM community_quizzes WHERE tenant_id=? AND (slug=? OR slug LIKE ?) AND id<>?', [tenantId, base, `${base}-%`, ownId || '']);
  const taken = new Set(rows.map(row => row.slug));
  if (!taken.has(base)) return base;
  let n = 2;
  while (taken.has(`${base}-${n}`)) n += 1;
  return `${base}-${n}`;
}

// ── The public page ──────────────────────────────────────────────────────────
router.get('/api/community/quizzes/:slug', publicLimiter, async (req, res) => {
  try {
    const [[row]] = await pool.query(
      "SELECT id, slug, title, description, theme, ask_contact, questions_json FROM community_quizzes WHERE tenant_id=? AND slug=? AND status='PUBLISHED' LIMIT 1",
      [req.tenantId, String(req.params.slug || '').slice(0, 160)]);
    if (!row) return res.status(404).json({ error: 'الاختبار مش موجود أو اتقفل' });
    res.set('Cache-Control', 'public, max-age=60');
    res.json(publicQuiz(row));
  } catch (error) { fail(res, error, 'read'); }
});

router.post('/api/community/quizzes/:slug/attempts', quizAttemptLimiter, optionalAuth, async (req, res) => {
  try {
    const [[quiz]] = await pool.query(
      "SELECT id, ask_contact, questions_json FROM community_quizzes WHERE tenant_id=? AND slug=? AND status='PUBLISHED' LIMIT 1",
      [req.tenantId, String(req.params.slug || '').slice(0, 160)]);
    if (!quiz) return res.status(404).json({ error: 'الاختبار مش موجود أو اتقفل' });
    const name = String(req.body?.name || '').trim().slice(0, 200);
    const phone = String(req.body?.phone || '').trim().slice(0, 40);
    if (quiz.ask_contact) {
      if (name.length < 2) return res.status(400).json({ error: 'اكتب اسمك' });
      if (toIdentity(phone).length < 8) return res.status(400).json({ error: 'اكتب رقم موبايل صحيح' });
    }
    const answers = req.body?.answers && typeof req.body.answers === 'object' && !Array.isArray(req.body.answers) ? req.body.answers : {};
    const graded = gradeAnswers(quiz.questions_json, answers);
    const kept = Object.fromEntries(graded.review.map(row => [row.questionId, row.chosen]));
    // A signed-in client's attempt is theirs; a visitor's is the name and number they gave, if the quiz asked.
    const client = req.user ? await resolveSubscriberRow(req, ['id']).catch(() => null) : null;
    await pool.query(
      `INSERT INTO community_quiz_attempts (id, tenant_id, quiz_id, subscriber_id, name, phone, answers_json, score, total) VALUES (?,?,?,?,?,?,?,?,?)`,
      [uuidv4(), req.tenantId, quiz.id, client?.id || null, name || null, phone || null, JSON.stringify(kept), graded.score, graded.total]);
    res.json(graded);
  } catch (error) { fail(res, error, 'attempt'); }
});

// ── The team's side ──────────────────────────────────────────────────────────
router.get('/api/admin/community/quizzes', requireAuth, requireAdminOrStaff, requirePermission('view_community'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT q.id, q.slug, q.title, q.description, q.theme, q.ask_contact, q.status, q.questions_json, q.created_by, q.created_at, q.updated_at,
              (SELECT COUNT(*) FROM community_quiz_attempts a WHERE a.tenant_id=q.tenant_id AND a.quiz_id=q.id) AS attempts,
              (SELECT ROUND(AVG(a.score / NULLIF(a.total,0)) * 100) FROM community_quiz_attempts a WHERE a.tenant_id=q.tenant_id AND a.quiz_id=q.id) AS average
         FROM community_quizzes q WHERE q.tenant_id=? AND q.status<>'ARCHIVED' ORDER BY q.created_at DESC LIMIT 300`, [req.tenantId]);
    res.json(rows.map(row => ({
      id: row.id, slug: row.slug, title: row.title, description: row.description || '', theme: row.theme, askContact: Boolean(row.ask_contact),
      status: row.status, questions: parseQuestions(row.questions_json), createdBy: row.created_by, createdAt: row.created_at, updatedAt: row.updated_at,
      attempts: Number(row.attempts) || 0, average: row.average === null ? null : Number(row.average),
    })));
  } catch (error) { fail(res, error, 'list'); }
});

/** Make or change a quiz. The address is the one typed, else made from the title, else «quiz-…»; another quiz's address is refused. */
router.post('/api/admin/community/quizzes', requireAuth, requireAdminOrStaff, requirePermission('manage_community_quizzes'), async (req, res) => {
  try {
    const quiz = normalizeQuiz(req.body || {});
    const id = String(req.body?.id || '').trim().slice(0, 36) || uuidv4();
    const [[existing]] = await pool.query('SELECT id, slug FROM community_quizzes WHERE id=? AND tenant_id=? LIMIT 1', [id, req.tenantId]);
    const typed = slugify(req.body?.slug);
    let slug = typed || existing?.slug || '';
    if (!slug) slug = await freeSlug(req.tenantId, slugify(quiz.title) || `quiz-${Math.random().toString(36).slice(2, 8)}`, id);
    const who = activityIdentity(null, req);
    await pool.query(
      `INSERT INTO community_quizzes (id, tenant_id, slug, title, description, theme, questions_json, ask_contact, status, created_by)
       VALUES (?,?,?,?,?,?,?,?,?,?)
       ON DUPLICATE KEY UPDATE slug=VALUES(slug), title=VALUES(title), description=VALUES(description), theme=VALUES(theme),
         questions_json=VALUES(questions_json), ask_contact=VALUES(ask_contact), status=VALUES(status)`,
      [id, req.tenantId, slug, quiz.title, quiz.description || null, quiz.theme, JSON.stringify(quiz.questions), quiz.askContact ? 1 : 0, quiz.status,
        who.actorName || who.actor || null]);
    res.json({ ok: true, id, slug, path: `/community/quiz/${slug}` });
  } catch (error) { fail(res, error, 'save'); }
});

/** Taken down, never erased: its attempts stay (status ARCHIVED, the address answers «اتقفل»). */
router.delete('/api/admin/community/quizzes/:id', requireAuth, requireAdminOrStaff, requirePermission('manage_community_quizzes'), async (req, res) => {
  try {
    const [result] = await pool.query("UPDATE community_quizzes SET status='ARCHIVED' WHERE id=? AND tenant_id=?", [req.params.id, req.tenantId]);
    if (!result.affectedRows) return res.status(404).json({ error: 'الاختبار مش موجود' });
    res.json({ ok: true });
  } catch (error) { fail(res, error, 'archive'); }
});

router.get('/api/admin/community/quizzes/:id/attempts', requireAuth, requireAdminOrStaff, requirePermission('view_community'), async (req, res) => {
  try {
    const [rows] = await pool.query(
      `SELECT id, name, phone, subscriber_id, score, total, created_at FROM community_quiz_attempts
        WHERE tenant_id=? AND quiz_id=? ORDER BY created_at DESC LIMIT 2000`, [req.tenantId, req.params.id]);
    res.json(rows.map(row => ({ id: row.id, name: row.name, phone: row.phone, subscriberId: row.subscriber_id, score: row.score, total: row.total, createdAt: row.created_at })));
  } catch (error) { fail(res, error, 'attempts'); }
});

module.exports = router;
