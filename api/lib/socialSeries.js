'use strict';

// «مساعد ذكاء اصطناعي … يكتب محتوى يعمل نشر من نفسه في اوقات معينه ,, يكتب سلسلة من المنشورات علي الصفحه» (the owner, 3 Dec 2026). The administration's AI
// (settings.adminAiConfig, lib/adminAi.js) writes a series of Facebook / Instagram posts from what the institute really offers — its published courses, their
// prices in pounds, the coming Dokki rounds, the website and the WhatsApp number — never an invented course, price or date. The posts come back as drafts; the
// page schedules each through POST /api/admin/social-posts, and lib/socialPublisher.js publishes it at its hour.

const { generateAdminAi } = require('./adminAi');
const { getTenantSetting } = require('./tenantSettings');
const { cairoToday } = require('./dates');

// One call writes at most five: the model spends part of its allowance thinking, and a longer series came back cut in the middle of its JSON (3 Dec 2026,
// gemini-2.5-flash). The page asks batch after batch, each told the titles already written so the series does not repeat itself.
const MAX_POSTS = 5;
const TYPE = { RECORDED: 'مسجّل', LIVE: 'لايف', MIX: 'مسجّل + لايف' };
const DAY = { SATURDAY: 'السبت', SUNDAY: 'الأحد', MONDAY: 'الاتنين', TUESDAY: 'التلات', WEDNESDAY: 'الأربع', THURSDAY: 'الخميس', FRIDAY: 'الجمعة' };
const clip = (text, max) => String(text || '').replace(/\s+/g, ' ').trim().slice(0, max);

/** What the institute offers, as the writer may cite it. The Tagamoa branch is stopped (the owner): its rounds are not offered. */
async function instituteFacts(db, tenantId, today) {
  const [courses] = await db.query(
    `SELECT id, COALESCE(NULLIF(title_ar, ''), title) AS title, short_description, type, instructor, price_egp
       FROM courses WHERE tenant_id = ? AND is_published = 1 AND deleted_at IS NULL ORDER BY sort_order, title LIMIT 40`, [tenantId]);
  const [rounds] = await db.query(
    `SELECT COALESCE(NULLIF(c.title_ar, ''), c.title) AS course, r.day_of_week, r.start_date
       FROM daqqi_rounds r JOIN courses c ON c.id = r.course_id AND c.tenant_id = r.tenant_id AND c.is_published = 1 AND c.deleted_at IS NULL
      WHERE r.tenant_id = ? AND r.status <> 'FINISHED' AND r.branch = 'DAQQI' AND r.start_date >= ? ORDER BY r.start_date LIMIT 15`, [tenantId, today]).catch(() => [[]]);
  const content = await getTenantSetting('content', { tenantId, fallback: {} }).catch(() => ({}));
  return {
    courses: courses.map(row => ({ id: row.id, title: row.title, type: TYPE[row.type] || row.type, instructor: row.instructor || null, priceEgp: Number(row.price_egp) || null, about: clip(row.short_description, 200) })),
    dokkiRounds: rounds.map(row => ({ course: row.course, day: DAY[row.day_of_week] || row.day_of_week, startsOn: String(row.start_date instanceof Date ? row.start_date.toISOString() : row.start_date).slice(0, 10) })),
    website: String(process.env.PUBLIC_SITE_URL || 'https://mahadnafsy.com').replace(/\/$/, ''),
    whatsapp: clip(content['footer.whatsapp'], 20) || null,
  };
}

const SYSTEM = `انت كاتب محتوى السوشيال ميديا لـ«معهد الدراسات النفسية» في مصر (الأونلاين وفرع الدقي). بتكتب منشورات فيسبوك وانستجرام بالعربي المصري البسيط، دافية ومحترمة وفيها قيمة حقيقية للقارئ (معلومة نفسية، سؤال، نصيحة، قصة قصيرة) وبعدها دعوة واضحة للحجز أو التواصل.
قواعد لازم تتبع:
- متخترعش كورس ولا سعر ولا ميعاد ولا خصم: استخدم بس اللي في «بيانات المعهد». لو مفيش سعر لكورس متذكرش سعر.
- متقولش «التجمع» خالص: الفرع ده واقف.
- متدّيش تشخيص ولا وعود علاج؛ المحتوى توعوي وتعليمي.
- كل منشور مختلف عن اللي قبله في الفكرة والبداية، والسلسلة ماشية بترتيب منطقي.
- من 60 لـ 220 كلمة للمنشور، مع 2-4 إيموجي بالكتير و3-6 هاشتاجات عربي في الآخر.
- رجّع JSON بس، من غير أي كلام قبله أو بعده، بالشكل ده: {"posts":[{"title":"عنوان قصير للمنشور","message":"نص المنشور كامل"}]}`;

/** The JSON the model returned, from a fenced block or the first { … } it holds. */
function readPosts(text) {
  const raw = String(text || '');
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(raw);
  const starts = ['{', '['].map(mark => raw.indexOf(mark)).filter(at => at >= 0);
  const from = starts.length ? Math.min(...starts) : -1;
  const body = fenced ? fenced[1] : from < 0 ? '' : raw.slice(from, raw.lastIndexOf(raw[from] === '[' ? ']' : '}') + 1);
  let parsed;
  try { parsed = JSON.parse(body); } catch { return []; }
  const list = Array.isArray(parsed) ? parsed : parsed?.posts;
  return (Array.isArray(list) ? list : [])
    .map(entry => (typeof entry === 'string' ? { title: '', message: entry } : { title: clip(entry?.title, 120), message: String(entry?.message || entry?.text || '').trim() }))
    .filter(entry => entry.message.length >= 20)
    .map(entry => ({ ...entry, message: entry.message.slice(0, 2200) }));
}

/**
 * Writes `count` posts on `brief` (what the series is about, its tone), about `courseIds` when given, else whatever fits from the catalogue.
 * Returns { posts: [{ title, message }], facts } — `facts` is what the writer was given, for the page to show what it rests on.
 */
async function writeSocialSeries(db, { tenantId, brief, count = 5, courseIds = [], written = [], part = null, today = cairoToday() }, generate = generateAdminAi) {
  const wanted = Math.min(MAX_POSTS, Math.max(1, Math.round(Number(count)) || 5));
  const facts = await instituteFacts(db, tenantId, today);
  const focus = courseIds.length ? facts.courses.filter(course => courseIds.includes(course.id)) : [];
  const settings = await getTenantSetting('settings', { tenantId, fallback: {} });
  const prompt = [
    `اكتب ${wanted} منشور${part ? ` (الجزء ${part.index} من ${part.of} في السلسلة)` : ''}.`,
    written.length ? `المنشورات اللي اتكتبت قبل كده في نفس السلسلة (متكررش أفكارها، كمّل بعدها): ${written.map(title => clip(title, 120)).slice(0, 30).join(' | ')}` : '',
    `الفكرة والهدف: ${clip(brief, 1500) || 'تعريف بالمعهد وكورساته وقيمة دراسة علم النفس'}`,
    focus.length ? `ركّز على الكورسات دي: ${focus.map(course => course.title).join('، ')}` : '',
    `النهارده ${today}.`,
    `بيانات المعهد (المصدر الوحيد للأسماء والأسعار والمواعيد):\n${JSON.stringify({ ...facts, courses: focus.length ? focus : facts.courses })}`,
  ].filter(Boolean).join('\n\n');
  const info = {};
  const text = await generate(settings.adminAiConfig, { systemPrompt: SYSTEM, messages: [{ role: 'user', content: prompt }], maxTokens: 8000 }, undefined, info);
  const posts = readPosts(text).slice(0, wanted);
  return { posts, facts: { courses: facts.courses.length, dokkiRounds: facts.dokkiRounds.length }, emptyReason: posts.length ? null : (info.emptyReason || 'UNREADABLE') };
}

module.exports = { writeSocialSeries, readPosts, MAX_POSTS };
