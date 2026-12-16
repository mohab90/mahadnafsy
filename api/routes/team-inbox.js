'use strict';
/**
 * «صندوق الرسائل» — the company's WhatsApp number, Facebook page and Instagram
 * account in one inbox that every sales rep works from.
 *
 * A conversation is the rep's it is assigned to; the others see who has it.
 * New people land with the rep who owns their lead, or with nobody until a
 * rep takes them — and answering an unowned conversation takes it, so two
 * reps cannot both answer the same customer. Anyone whose data scope is
 * «everything» (the sales manager, the owner) sees and moves every
 * conversation; a rep can hand their own to a colleague.
 *
 * Replies go out from the company identity the conversation came in on, not
 * a rep's personal number, and are recorded on the CRM timeline with the
 * provider's id, so WhatsApp's delivered / read ticks come back onto them.
 */
const { createHash } = require('crypto');
const express = require('express');
const { paymentEgpSql } = require('../lib/paymentEgp');
const router = express.Router();

const logger = require('../lib/logger').child({ module: 'team-inbox' });
const { pool } = require('../lib/db');
const { uuidv4 } = require('../lib/id');
const { isCategoryOpen, sendWhatsApp, sendWhatsAppTemplate, listMetaTemplates } = require('../lib/whatsapp');
const inboxMedia = require('../lib/inboxMedia');
const { toDialable } = require('../lib/phoneNumber');
const { sendMessengerMessage, explainSendFailure, PLATFORM: SOCIAL } = require('../lib/messenger');
const { displayName, fillSocialName, isPlaceholderName } = require('../lib/socialProfile');
const { getSendableChannel } = require('../lib/messagingChannels');
const { distributeWaiting, inboxStaff, isWindowOpen, recordOnThread, replyMode, PLATFORMS } = require('../lib/inboxThreads');
const { NOTE: LINK_NOTE, linkThreadByPhone } = require('../lib/inboxPhoneLink');
const { addSocialContact } = require('./social-contacts');
const { loadSettings: loadBotSettings } = require('../lib/inboxBot');
const { createNotification } = require('../lib/notification');
const { allowedView, mayOpenThread, saveTeamInboxSettings, signed, teamInboxSettings } = require('../lib/teamInboxSettings');
const { inboxAccess, isInboxSupervisor, threadScopeSql } = require('../lib/inboxAccess');
const { requireAuth, requireAdminOrStaff, requireChannel } = require('../middleware/auth');
const { bulkOperationLimiter } = require('../middleware/rateLimits');
const { canDelete, refusalMessage, resolveDeleteRights, REFUSAL_CODE } = require('../lib/deleteRights');
const { DEPARTMENT_LABEL } = require('../lib/ticketRouting');

const guard = [requireAuth, requireAdminOrStaff, requireChannel('inbox')];
const me = req => req.staffRecord?.id || null;
// The supervisors (owner, admin, manager) see and manage the whole inbox; the agents their own conversations (lib/inboxAccess.js).
const seesAll = req => isInboxSupervisor(req.staffRecord, req.isSuperAdmin);

const TYPE = { whatsapp: 'WHATSAPP', messenger: 'MESSENGER', instagram: 'INSTAGRAM' };

const SEND_FAILURES = {
  daily_limit_reached: 'رقم الشركة وصل للحد اليومي — كلّم الإدارة ترفعه',
  invalid_number: 'رقم العميل مش صالح للإرسال',
  channel_unavailable: 'القناة اللي المحادثة جت عليها مش متصلة — كلّم الإدارة',
  not_configured: 'مفيش قناة متصلة — كلّم الإدارة',
  category_disabled: 'الرد من صندوق الرسائل مقفول — الإدارة تفتحه من «صحة الرسايل ← أنواع رسايل الواتساب المسموح بيها» (الرد على العملاء)',
  no_answer: 'الواتساب ما ردش في الوقت — الملف ممكن يكون وصل. بص على المحادثة على الموبايل قبل ما تبعته تاني',
  templates_need_meta: 'القوالب محتاجة رقم الشركة على واتساب الرسمي (Meta Cloud API)',
  template_required: 'اختار قالب',
};

function fail(res, error, where) {
  if (error?.statusCode) return res.status(error.statusCode).json({ error: error.message, code: error.code });
  logger.error(where, error);
  return res.status(500).json({ error: 'Internal server error' });
}

const refuse = (statusCode, message, code) => Object.assign(new Error(message), { statusCode, code });

const THREAD_COLUMNS = `t.id, t.platform, t.contact_key, t.channel_id, t.lead_id, t.subscriber_id,
  COALESCE(s.name, l.name, t.contact_name) AS name, COALESCE(s.phone, l.phone) AS phone,
  t.assigned_staff_id, st.name AS assigned_name, COALESCE(t.department, 'sales') AS department, t.status, t.unread_count, t.last_direction,
  t.last_preview, t.last_message_at, t.last_inbound_at, t.labels, t.bot_paused, t.bot_replies, l.hidden AS lead_hidden,
  (t.platform <> 'whatsapp' AND t.lead_id IS NOT NULL AND COALESCE(CASE t.platform WHEN 'messenger' THEN l.${SOCIAL.messenger.idColumn} ELSE l.${SOCIAL.instagram.idColumn} END, '') <> t.contact_key) AS lead_tied`;
const THREAD_JOINS = `
  LEFT JOIN leads l       ON l.id = t.lead_id AND l.tenant_id = t.tenant_id
  LEFT JOIN subscribers s ON s.id = t.subscriber_id AND s.tenant_id = t.tenant_id
  LEFT JOIN staff st      ON st.id = t.assigned_staff_id AND st.tenant_id = t.tenant_id`;

const parseLabels = raw => {
  try { const list = JSON.parse(raw || '[]'); return Array.isArray(list) ? list.map(String) : []; } catch { return []; }
};
const present = row => ({
  ...row,
  // Never blank: the real name, else the number, else the channel and the end of the id.
  display_name: displayName({ name: row.name, platform: row.platform, contactKey: row.contact_key, phone: row.phone }),
  unread_count: Number(row.unread_count) || 0,
  windowOpen: isWindowOpen(row.last_inbound_at),
  // How a reply goes out now: text | human_agent | template | closed.
  replyMode: replyMode(row.platform, row.last_inbound_at),
  labels: parseLabels(row.labels),
  bot_paused: !!row.bot_paused,
  unadded: isUnadded(row),
  // Tied to somebody by a number, not the record the conversation began with: «فك الربط» is offered.
  tied: Boolean(row.subscriber_id) || Boolean(Number(row.lead_tied)),
  bot_replies: Number(row.bot_replies) || 0,
});

/** Only wrote so far: not a client, nor a lead anybody works. «إضافة كليد» is what makes it one. */
const isUnadded = row => !row.subscriber_id && (!row.lead_id || Boolean(Number(row.lead_hidden)));

/** A label as stored: trimmed, single-spaced, at most 30 characters. */
const cleanLabel = value => String(value || '').replace(/\s+/g, ' ').trim().slice(0, 30);

/**
 * One thread the caller may see, or a refusal. Two gates, both: their DATA SCOPE (lib/inboxAccess.js — only the conversations of their own
 * leads and clients, or of their branch; an out-of-scope id answers 404 as if it did not exist), then the assignment rule below.
 */
async function visibleThread(req, id, db = pool) {
  const access = await inboxAccess(req, db);
  const scope = threadScopeSql(access);
  const [[thread]] = await db.query(
    `SELECT ${THREAD_COLUMNS} FROM inbox_threads t ${THREAD_JOINS} WHERE t.tenant_id=? AND t.id=?${scope.sql ? ` AND ${scope.sql}` : ''} LIMIT 1`,
    [req.tenantId, id, ...scope.params]);
  if (!thread) throw refuse(404, 'المحادثة مش موجودة');
  // «pool»: mine and the ones nobody has taken. «own»: only mine — whoever oversees others (everything, or a branch) still sees all of theirs.
  if (!mayOpenThread({ seesAll: access.wide, me: me(req), thread, settings: access.settings })) {
    throw refuse(403, thread.assigned_staff_id ? `المحادثة دي مع ${thread.assigned_name || 'زميل تاني'}` : 'المحادثة دي لسه متوزعتش على مندوبة', 'THREAD_TAKEN');
  }
  return thread;
}

/**
 * GET /api/admin/team-inbox/threads
 *   view      mine (default) | unassigned | all — «all» is mine + unassigned for a rep
 *   platform  whatsapp | messenger | instagram
 *   status    open (default) | closed
 *   q         name or number
 *   before    last_message_at of the last row shown, for the next page
 */
router.get('/api/admin/team-inbox/threads', ...guard, async (req, res) => {
  try {
    const where = ['1=1'];
    const params = [];
    const access = await inboxAccess(req);
    const { settings } = access;
    // Only the conversations the caller's data scope reaches — every filter below (search included) narrows inside it.
    const scope = threadScopeSql(access);
    if (scope.sql) { where.push(scope.sql); params.push(...scope.params); }
    // In «own» a rep has one list — hers — whatever she asks for.
    const view = allowedView({ seesAll: access.wide, requested: req.query.view, settings });
    if (view === 'mine') { where.push('t.assigned_staff_id = ?'); params.push(me(req)); }
    else if (view === 'unassigned') where.push('t.assigned_staff_id IS NULL');
    else if (!access.wide) { where.push('(t.assigned_staff_id = ? OR t.assigned_staff_id IS NULL)'); params.push(me(req)); }
    if (PLATFORMS.includes(req.query.platform)) { where.push('t.platform = ?'); params.push(req.query.platform); }
    // «مع مين»: one agent's conversations — for the people who oversee others (a rep's list is hers alone).
    const staffFilter = String(req.query.staff || '').trim();
    if (staffFilter && access.wide) { where.push('t.assigned_staff_id = ?'); params.push(staffFilter.slice(0, 64)); }
    where.push('t.status = ?'); params.push(req.query.status === 'closed' ? 'closed' : 'open');
    if (req.query.unread === '1') where.push('t.unread_count > 0');
    // Waiting on us: the customer spoke last.
    if (req.query.waiting === '1') where.push("t.last_direction = 'IN'");
    const label = cleanLabel(req.query.label);
    if (label) { where.push('JSON_CONTAINS(COALESCE(t.labels, \'[]\'), JSON_QUOTE(?))'); params.push(label); }
    const q = String(req.query.q || '').trim().slice(0, 60);
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, m => `\\${m}`)}%`;
      where.push('(t.contact_name LIKE ? OR t.contact_key LIKE ? OR l.name LIKE ? OR s.name LIKE ?)');
      params.push(like, like, like, like);
    }
    if (req.query.before) { where.push('t.last_message_at < ?'); params.push(new Date(String(req.query.before))); }
    const limit = Math.min(100, Math.max(1, Number(req.query.limit) || 40));
    const [rows] = await pool.query(
      `SELECT ${THREAD_COLUMNS} FROM inbox_threads t ${THREAD_JOINS}
        WHERE t.tenant_id = ? AND ${where.join(' AND ')}
        ORDER BY t.last_message_at DESC LIMIT ?`,
      [req.tenantId, ...params, limit]);
    // Conversations whose person Meta has not yet named are asked about in the background; the next poll shows the name.
    for (const row of rows.filter(r => r.platform !== 'whatsapp' && isPlaceholderName(r.name)).slice(0, 5)) {
      void fillSocialName(pool, { tenantId: req.tenantId, platform: row.platform, contactKey: row.contact_key, channelId: row.channel_id, leadId: row.lead_id });
    }
    res.json({ threads: rows.map(present), hasMore: rows.length === limit, seesAll: access.wide, repVisibility: settings.repVisibility });
  } catch (error) { fail(res, error, '[team-inbox list]'); }
});

/**
 * GET /api/admin/team-inbox/unified — the conversations on the customer service page («صندوق خدمة العملاء»), beside the site's
 * enquiries and the support tickets: «كل الرسايل في مكان واحد، فلتر بالقسم، تحويل لموظف، وأرشفة بدل المسح» (the owner, 16 Dec 2026).
 *   archive     1: the closed conversations (a closed one is the archive: nothing here is ever deleted)
 *   department  one of the departments a ticket has (lib/ticketRouting.js); a conversation with none is the sales team's
 *   assignee    mine | none | a staff id (the last for whoever oversees the inbox)
 *   platform    whatsapp | messenger | instagram
 *   q           name or number
 * The same data scope as the inbox itself: an agent sees the conversations handed to her.
 */
router.get('/api/admin/team-inbox/unified', ...guard, async (req, res) => {
  try {
    const access = await inboxAccess(req);
    const where = [];
    const params = [req.tenantId];
    const scope = threadScopeSql(access);
    if (scope.sql) { where.push(scope.sql); params.push(...scope.params); }
    where.push('t.status = ?'); params.push(req.query.archive === '1' ? 'closed' : 'open');
    const department = String(req.query.department || '');
    if (Object.prototype.hasOwnProperty.call(DEPARTMENT_LABEL, department)) { where.push("COALESCE(t.department, 'sales') = ?"); params.push(department); }
    const assignee = String(req.query.assignee || '').trim();
    if (assignee === 'mine') { where.push('t.assigned_staff_id = ?'); params.push(me(req)); }
    else if (assignee === 'none') where.push('t.assigned_staff_id IS NULL');
    else if (assignee && access.wide) { where.push('t.assigned_staff_id = ?'); params.push(assignee.slice(0, 64)); }
    if (PLATFORMS.includes(req.query.platform)) { where.push('t.platform = ?'); params.push(req.query.platform); }
    const q = String(req.query.q || '').trim().slice(0, 60);
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, m => `\\${m}`)}%`;
      where.push('(t.contact_name LIKE ? OR t.contact_key LIKE ? OR l.name LIKE ? OR s.name LIKE ? OR l.phone LIKE ? OR s.phone LIKE ?)');
      params.push(like, like, like, like, like, like);
    }
    const [[rows], [[{ total }]]] = await Promise.all([
      pool.query(`SELECT ${THREAD_COLUMNS} FROM inbox_threads t ${THREAD_JOINS} WHERE t.tenant_id = ? AND ${where.join(' AND ')} ORDER BY t.last_message_at DESC LIMIT 100`, params),
      pool.query(`SELECT COUNT(*) AS total FROM inbox_threads t ${THREAD_JOINS} WHERE t.tenant_id = ? AND ${where.join(' AND ')}`, params),
    ]);
    res.json({ conversations: rows.map(present), total: Number(total) || 0, departments: DEPARTMENT_LABEL, seesAll: access.wide });
  } catch (error) { fail(res, error, '[team-inbox unified]'); }
});

/** Forward a conversation to another department (a ticket's departments). Whoever oversees the inbox, or the agent who has it. */
router.post('/api/admin/team-inbox/threads/:id/department', ...guard, async (req, res) => {
  try {
    const thread = await visibleThread(req, req.params.id);
    if (!(await inboxAccess(req)).wide && thread.assigned_staff_id !== me(req)) {
      throw refuse(403, 'استلم المحادثة الأول عشان تقدر تحوّلها', 'NOT_OWNER');
    }
    const department = String(req.body?.department || '');
    if (!Object.prototype.hasOwnProperty.call(DEPARTMENT_LABEL, department)) throw refuse(400, 'القسم مش معروف', 'UNKNOWN_DEPARTMENT');
    await pool.query('UPDATE inbox_threads SET department=? WHERE tenant_id=? AND id=?', [department, req.tenantId, thread.id]);
    res.json({ ok: true, department, label: DEPARTMENT_LABEL[department] });
  } catch (error) { fail(res, error, '[team-inbox department]'); }
});

/** The badges: what is waiting on me, and what nobody has taken. */
router.get('/api/admin/team-inbox/counts', ...guard, async (req, res) => {
  try {
    // The badges count only what the caller may open: a rep's «غير مستلمة» is the unowned conversations of her own leads, not the company's.
    const access = await inboxAccess(req);
    const scope = threadScopeSql(access);
    const [[row]] = await pool.query(
      `SELECT SUM(t.assigned_staff_id = ?) AS mine,
              SUM(t.assigned_staff_id = ? AND t.unread_count > 0) AS mineUnread,
              SUM(t.assigned_staff_id IS NULL) AS unassigned,
              COUNT(*) AS allOpen
         FROM inbox_threads t ${THREAD_JOINS}
        WHERE t.tenant_id = ? AND t.status = 'open'${scope.sql ? ` AND ${scope.sql}` : ''}`,
      [me(req), me(req), req.tenantId, ...scope.params]);
    const ownOnly = !access.wide && access.settings.repVisibility === 'own';
    res.json({
      mine: Number(row.mine) || 0, mineUnread: Number(row.mineUnread) || 0,
      // In «own» the ones nobody has taken are not a rep's to know about.
      unassigned: ownOnly ? 0 : Number(row.unassigned) || 0, all: access.wide ? Number(row.allOpen) || 0 : null,
    });
  } catch (error) { fail(res, error, '[team-inbox counts]'); }
});

/** One conversation with its messages, oldest first. Opening your own marks it read. */
router.get('/api/admin/team-inbox/threads/:id', ...guard, async (req, res) => {
  try {
    let thread = await visibleThread(req, req.params.id);
    // A number written in a conversation from before numbers were read is looked up when it is opened.
    if (isUnadded(thread)) {
      const [said] = await pool.query("SELECT notes FROM communications WHERE tenant_id=? AND thread_id=? AND direction='IN' ORDER BY date DESC LIMIT 50", [req.tenantId, thread.id]);
      const linked = await linkThreadByPhone(pool, { tenantId: req.tenantId, threadId: thread.id, texts: said.map(row => row.notes) })
        .catch(error => { logger.warn('[team-inbox] phone link failed', error.message); return null; });
      if (linked) thread = await visibleThread(req, thread.id);
    }
    // Opening a conversation Meta has not named yet asks for the name now, so the header is not «زائر ماسنجر».
    if (thread.platform !== 'whatsapp' && isPlaceholderName(thread.name)) {
      thread.name = await fillSocialName(pool, { tenantId: req.tenantId, platform: thread.platform, contactKey: thread.contact_key, channelId: thread.channel_id, leadId: thread.lead_id }) || thread.name;
    }
    const [messages] = await pool.query(
      `SELECT c.id, c.type, c.direction, c.date, c.notes AS text, c.delivery_status,
              c.staff_id, st.name AS staff_name, (c.outcome = 'BOT') AS by_bot
         FROM communications c
         LEFT JOIN staff st ON st.id = c.staff_id AND st.tenant_id = c.tenant_id
        WHERE c.tenant_id = ? AND c.thread_id = ?
        ORDER BY c.date DESC LIMIT 300`,
      [req.tenantId, thread.id]);
    if (thread.assigned_staff_id && thread.assigned_staff_id === me(req) && thread.unread_count > 0) {
      await pool.query('UPDATE inbox_threads SET unread_count = 0 WHERE tenant_id=? AND id=?', [req.tenantId, thread.id]);
      thread.unread_count = 0;
    }
    // The team's notes, drawn in the timeline between the messages.
    const [notes] = await pool.query(
      `SELECT n.id, n.body, n.created_at AS date, n.staff_id, st.name AS staff_name
         FROM inbox_notes n LEFT JOIN staff st ON st.id = n.staff_id AND st.tenant_id = n.tenant_id
        WHERE n.tenant_id = ? AND n.thread_id = ? ORDER BY n.created_at DESC LIMIT 100`,
      [req.tenantId, thread.id]);
    const bot = await loadBotSettings(req.tenantId).catch(() => null);
    res.json({ thread: present(thread), messages: messages.reverse(), notes: notes.reverse(), botEnabled: !!(bot?.enabled && bot.platforms[thread.platform]) });
  } catch (error) { fail(res, error, '[team-inbox thread]'); }
});

/**
 * «إضافة كليد» from inside the conversation { phone, name, courseId }: the same add as «عملاء السوشيال». A number that is already a client's or a lead's ties the
 * conversation to that person instead of refusing (29 Nov 2026).
 */
router.post('/api/admin/team-inbox/threads/:id/lead', ...guard, async (req, res) => {
  try {
    const thread = await visibleThread(req, req.params.id);
    if (!isUnadded(thread)) throw refuse(409, 'المحادثة دي مربوطة بعميل أو ليد بالفعل', 'ALREADY_LINKED');
    if (!thread.lead_id) throw refuse(409, 'المحادثة دي مالهاش سجل لسه — استنى رسالة جديدة من العميل', 'NO_CONTACT');
    let answer;
    try {
      answer = await addSocialContact(req, thread.lead_id);
    } catch (error) {
      const holder = error.code === 'PHONE_IN_USE' ? error.details : null;
      if (!holder?.existingId) throw error;
      const client = holder.type === 'subscriber';
      await pool.query(`UPDATE inbox_threads SET ${client ? 'subscriber_id' : 'lead_id'}=? WHERE tenant_id=? AND id=?`, [holder.existingId, req.tenantId, thread.id]);
      answer = { ok: true, linked: client ? 'client' : 'lead', leadId: holder.existingId };
    }
    res.json(answer);
  } catch (error) { fail(res, error, '[team-inbox add lead]'); }
});

/** «فك الربط»: the conversation was tied to the wrong client. It is not tied again by itself (lib/inboxPhoneLink.js reads this note). */
router.post('/api/admin/team-inbox/threads/:id/unlink', ...guard, async (req, res) => {
  try {
    const thread = await visibleThread(req, req.params.id);
    if (!present(thread).tied) throw refuse(409, 'المحادثة دي مش مربوطة بحد', 'NOT_LINKED');
    // Back to the record the conversation began with: the client off it, or the lead the number named replaced by the person who wrote.
    const [[own]] = !thread.subscriber_id && SOCIAL[thread.platform]
      ? await pool.query(`SELECT id FROM leads WHERE tenant_id=? AND ${SOCIAL[thread.platform].idColumn}=? AND deleted_at IS NULL LIMIT 1`, [req.tenantId, thread.contact_key]) : [[]];
    if (thread.subscriber_id) await pool.query('UPDATE inbox_threads SET subscriber_id=NULL WHERE tenant_id=? AND id=?', [req.tenantId, thread.id]);
    else await pool.query('UPDATE inbox_threads SET lead_id=? WHERE tenant_id=? AND id=?', [own?.id || null, req.tenantId, thread.id]);
    await pool.query('INSERT INTO inbox_notes (id, tenant_id, thread_id, staff_id, body) VALUES (?,?,?,?,?)',
      [uuidv4(), req.tenantId, thread.id, me(req), `${LINK_NOTE} — اتفك الربط من ${thread.name || 'العميل'}`]);
    res.json({ ok: true });
  } catch (error) { fail(res, error, '[team-inbox unlink]'); }
});

/** Take an unowned conversation. */
// Nobody takes a conversation by hand any more (26 Nov 2026): the agents are handed them as they arrive, and a supervisor hands one over
// with «تحويل». A conversation the caller cannot see is still a 404, as on every route here.
router.post('/api/admin/team-inbox/threads/:id/claim', ...guard, async (req, res) => {
  try {
    await visibleThread(req, req.params.id);
    if (seesAll(req)) throw refuse(403, 'المشرف مش بيستلم محادثات — حوّلها لواحدة من البنات', 'SUPERVISOR_NO_CLAIM');
    throw refuse(403, 'المحادثات بتتوزع عليكي تلقائياً — مفيش استلام يدوي', 'AUTO_ASSIGNED');
  } catch (error) { fail(res, error, '[team-inbox claim]'); }
});

/** Hand a conversation to a colleague (or back to the unassigned queue). */
router.post('/api/admin/team-inbox/threads/:id/assign', ...guard, async (req, res) => {
  try {
    const thread = await visibleThread(req, req.params.id);
    if (!(await inboxAccess(req)).wide && thread.assigned_staff_id !== me(req)) {
      throw refuse(403, 'استلم المحادثة الأول عشان تقدر تحوّلها', 'NOT_OWNER');
    }
    const staffId = req.body?.staffId ? String(req.body.staffId) : null;
    let target = null;
    if (staffId) {
      [[target]] = await pool.query(
        'SELECT id, name FROM staff WHERE tenant_id=? AND id=? AND is_active=1 AND deleted_at IS NULL LIMIT 1',
        [req.tenantId, staffId]);
      if (!target) throw refuse(404, 'الموظف مش موجود');
      if (!(await inboxStaff(pool, req.tenantId)).some(row => row.id === target.id)) throw refuse(400, `${target.name} معندوش صلاحية صندوق الرسائل`);
    }
    await pool.query(
      'UPDATE inbox_threads SET assigned_staff_id=?, assigned_at=IF(? IS NULL, NULL, NOW()) WHERE tenant_id=? AND id=?',
      [staffId, staffId, req.tenantId, thread.id]);
    if (target && target.id !== me(req)) {
      await createNotification('inbox', 'اتحولتلك محادثة',
        `${req.staffRecord?.name || 'الإدارة'} حوّلك محادثة ${thread.name || thread.contact_key}`,
        { threadId: thread.id, leadId: thread.lead_id }, req.tenantId, target.id).catch(() => {});
    }
    res.json({ ok: true, assignedTo: target ? { id: target.id, name: target.name } : null });
  } catch (error) { fail(res, error, '[team-inbox assign]'); }
});

/** Close a finished conversation, or reopen one. A new message reopens it anyway. */
router.post('/api/admin/team-inbox/threads/:id/status', ...guard, async (req, res) => {
  try {
    const thread = await visibleThread(req, req.params.id);
    const status = req.body?.status === 'closed' ? 'closed' : 'open';
    await pool.query('UPDATE inbox_threads SET status=?, unread_count=IF(?=\'closed\', 0, unread_count) WHERE tenant_id=? AND id=?',
      [status, status, req.tenantId, thread.id]);
    res.json({ ok: true, status });
  } catch (error) { fail(res, error, '[team-inbox status]'); }
});

/**
 * POST /api/admin/team-inbox/threads/:id/reply
 *   { text }                         inside the 24-hour window
 *   { template: {name, language, params} }   WhatsApp, any time
 */
// Replies being sent now, by conversation and content: a second press while the first is still with Meta is not a second message (1 Dec 2026).
const sendingNow = new Set();

router.post('/api/admin/team-inbox/threads/:id/reply', ...guard, bulkOperationLimiter, async (req, res) => {
  let sendingKey = null;
  try {
    // An owner's account with no staff row answers without taking the
    // conversation: a conversation belongs to someone who can be handed it.
    if (!me(req) && !seesAll(req)) throw refuse(403, 'الحساب ده مش مربوط بموظف');
    let thread = await visibleThread(req, req.params.id);
    const text = String(req.body?.text || '').trim().slice(0, 4000);
    const template = req.body?.template && req.body.template.name ? req.body.template : null;
    // A picture, a file or a recorded voice note (lib/inboxMedia.js), with the text as its caption.
    const file = template ? null : inboxMedia.readMedia(req.body?.media);
    if (!text && !template && !file) throw refuse(400, 'اكتب الرسالة');
    if (template && thread.platform !== 'whatsapp') throw refuse(400, 'القوالب للواتساب بس');
    // After 24 hours: WhatsApp takes a template only; Messenger and Instagram take a person's reply for 7 days (HUMAN_AGENT), then nothing.
    const mode = replyMode(thread.platform, thread.last_inbound_at);
    if (!template && mode === 'template') throw refuse(409, 'عدّت 24 ساعة على آخر رسالة من العميل — ميتا مش هتوصّل رسالة عادية. ابعت قالب.', 'WINDOW_CLOSED');
    if (!template && mode === 'closed') throw refuse(409, 'عدّى 7 أيام على آخر رسالة من العميل — ميتا مش هتقبل رد لحد ما يبعت تاني.', 'WINDOW_CLOSED');
    const humanAgent = mode === 'human_agent';

    // Answering an unowned conversation takes it — the same conditional
    // UPDATE as «استلام», so two reps answering at once cannot both win.
    // A supervisor (Hazem) answers without taking it: a supervisor is never handed a conversation (26 Nov 2026).
    if (!thread.assigned_staff_id && me(req) && !seesAll(req)) {
      const [taken] = await pool.query(
        'UPDATE inbox_threads SET assigned_staff_id=?, assigned_at=NOW() WHERE tenant_id=? AND id=? AND assigned_staff_id IS NULL',
        [me(req), req.tenantId, thread.id]);
      if (!taken.affectedRows) thread = await visibleThread(req, thread.id);
    }

    const key = `${thread.id}|${createHash('sha256').update(JSON.stringify([text, template, req.body?.media?.base64 || null])).digest('hex')}`;
    if (sendingNow.has(key)) throw refuse(409, 'الرسالة دي بتتبعت دلوقتي — استنى ثواني');
    sendingNow.add(sendingKey = key);

    let result;
    let textError = null;
    let channelId = thread.channel_id || null;
    // With the option on, the rep's first name goes under the reply — the customer sees who is answering from the company number.
    const outgoing = signed(text, req.staffRecord?.name, await teamInboxSettings(req.tenantId));
    // Direct, not queued: a reply typed in the conversation, and the person
    // who typed it is told here whether WhatsApp took it.
    if (file && thread.platform === 'whatsapp') {
      // Files go out from the Cloud API number (Meta's media store); the reply switch is the same as for text.
      if (!await isCategoryOpen('inbox_reply', req.tenantId)) throw refuse(409, SEND_FAILURES.category_disabled);
      const resolved = (channelId && await getSendableChannel({ tenantId: req.tenantId, channelId, kind: 'whatsapp' }).catch(() => null))
        || await getSendableChannel({ tenantId: req.tenantId, kind: 'whatsapp' }).catch(() => null);
      if (!resolved || resolved.row.provider !== 'meta') throw refuse(409, 'الملفات بتتبعت من رقم الواتساب Cloud API بس — القناة دي مش منه');
      channelId = resolved.row.id;
      result = await inboxMedia.sendWhatsAppMedia(toDialable(thread.contact_key) || thread.contact_key, file, outgoing, resolved.credentials)
        // A file refused before it left is the sender's to read; no answer from WhatsApp is not a refusal.
        .catch(error => { if (error.statusCode) throw error; logger.warn('[team-inbox reply] no answer', { message: error.message }); return { ok: false, reason: 'no_answer' }; });
    } else if (file) {
      const resolved = (channelId && await getSendableChannel({ tenantId: req.tenantId, channelId, kind: 'messenger' }).catch(() => null))
        || await getSendableChannel({ tenantId: req.tenantId, kind: 'messenger' }).catch(() => null);
      if (!resolved) throw refuse(409, SEND_FAILURES.not_configured);
      channelId = resolved.row.id;
      result = await inboxMedia.sendMessengerMedia(thread.contact_key, file, resolved.credentials, { humanAgent });
      // Messenger carries no caption: the text goes after the file as its own message.
      if (result.ok && text) {
        const caption = await sendMessengerMessage(thread.contact_key, outgoing, resolved.credentials, { humanAgent });
        if (!caption.ok) textError = `الملف اتبعت، بس الكلام اللي معاه لأ: ${explainSendFailure(caption.reason, { humanAgent }) || 'لم يتم الإرسال'}`;
      }
    } else if (thread.platform === 'whatsapp') {
      result = template
        ? await sendWhatsAppTemplate(thread.contact_key, template, { tenantId: req.tenantId, channelId, category: 'inbox_reply' })
        : await sendWhatsApp(thread.contact_key, outgoing, { tenantId: req.tenantId, channelId, category: 'inbox_reply' });
      channelId = result.channelId || channelId;
    } else {
      // Messenger and Instagram answer through the page's token.
      const resolved = (channelId && await getSendableChannel({ tenantId: req.tenantId, channelId, kind: 'messenger' }).catch(() => null))
        || await getSendableChannel({ tenantId: req.tenantId, kind: 'messenger' }).catch(() => null);
      if (!resolved) throw refuse(409, SEND_FAILURES.not_configured);
      channelId = resolved.row.id;
      result = await sendMessengerMessage(thread.contact_key, outgoing, resolved.credentials, { humanAgent });
    }
    if (!result?.ok) {
      const reason = typeof result?.reason === 'string' ? result.reason : null;
      return res.status(502).json({
        error: (reason && SEND_FAILURES[reason]) || explainSendFailure(result?.reason, { humanAgent }) || 'لم يتم الإرسال',
        reason: reason || undefined,
      });
    }

    const shown = template
      ? `📋 قالب «${template.name}»${(template.params || []).length ? `: ${template.params.join(' · ')}` : ''}`
      : file ? inboxMedia.mediaLabel(file, text && !textError ? outgoing : '') : outgoing;
    const prefix = thread.platform === 'whatsapp' ? '' : SOCIAL[thread.platform].idPrefix;
    const id = uuidv4();
    const now = new Date();
    // The customer has it: a failure to file it here is not told as a failed send, which would be sent again (1 Dec 2026).
    try {
      await pool.query(
        `INSERT INTO communications
           (id, tenant_id, lead_id, subscriber_id, type, direction, provider_message_id, channel_id,
            thread_id, delivery_status, date, notes, staff_id, created_at)
         VALUES (?,?,?,?,?, 'OUT', ?, ?, ?, ?, ?, ?, ?, NOW())
         -- Its echo from Meta may have been filed a moment earlier (lib/messenger.js recordMessengerEcho): the row is then this reply's, with who sent it.
         ON DUPLICATE KEY UPDATE staff_id = VALUES(staff_id), notes = VALUES(notes)`,
        [id, req.tenantId, thread.lead_id, thread.subscriber_id, TYPE[thread.platform],
          result.idMessage ? `${prefix}${result.idMessage}` : null, channelId, thread.id,
          result.idMessage ? 'sent' : null, now, shown, me(req)]);
      await recordOnThread(pool, { tenantId: req.tenantId, threadId: thread.id, direction: 'OUT', text: shown, at: now });
      // A person answered: the bot leaves this conversation to them.
      await pool.query('UPDATE inbox_threads SET bot_paused=1 WHERE tenant_id=? AND id=?', [req.tenantId, thread.id]);
    } catch (error) { logger.error('[team-inbox reply] sent, not recorded', { threadId: thread.id, message: error.message }); }
    res.json({ ok: true, id, messageId: result.idMessage || null, ...(textError ? { textError } : {}) });
  } catch (error) { fail(res, error, '[team-inbox reply]'); } finally { if (sendingKey) sendingNow.delete(sendingKey); }
});

/** The conversation's labels, replaced as a whole. */
router.post('/api/admin/team-inbox/threads/:id/labels', ...guard, async (req, res) => {
  try {
    const thread = await visibleThread(req, req.params.id);
    const labels = [...new Set((Array.isArray(req.body?.labels) ? req.body.labels : []).map(cleanLabel).filter(Boolean))].slice(0, 8);
    await pool.query('UPDATE inbox_threads SET labels=? WHERE tenant_id=? AND id=?',
      [labels.length ? JSON.stringify(labels) : null, req.tenantId, thread.id]);
    res.json({ ok: true, labels });
  } catch (error) { fail(res, error, '[team-inbox labels]'); }
});

/** Every label in use, most used first — the suggestions under the label box. */
router.get('/api/admin/team-inbox/labels', ...guard, async (req, res) => {
  try {
    // The labels of the conversations the caller may see, not the whole company's.
    const scope = threadScopeSql(await inboxAccess(req));
    const [rows] = await pool.query(
      `SELECT t.labels FROM inbox_threads t ${THREAD_JOINS}
        WHERE t.tenant_id=? AND t.labels IS NOT NULL${scope.sql ? ` AND ${scope.sql}` : ''} ORDER BY t.last_message_at DESC LIMIT 2000`,
      [req.tenantId, ...scope.params]);
    const used = new Map();
    for (const row of rows) for (const label of parseLabels(row.labels)) used.set(label, (used.get(label) || 0) + 1);
    res.json([...used.entries()].sort((a, b) => b[1] - a[1]).slice(0, 40).map(([label, count]) => ({ label, count })));
  } catch (error) { fail(res, error, '[team-inbox label list]'); }
});

/** A note for the team on this conversation. The customer never sees it. */
router.post('/api/admin/team-inbox/threads/:id/notes', ...guard, async (req, res) => {
  try {
    const thread = await visibleThread(req, req.params.id);
    const body = String(req.body?.body || '').trim().slice(0, 2000);
    if (!body) throw refuse(400, 'اكتب الملاحظة');
    const id = uuidv4();
    await pool.query('INSERT INTO inbox_notes (id, tenant_id, thread_id, staff_id, body) VALUES (?,?,?,?,?)',
      [id, req.tenantId, thread.id, me(req), body]);
    res.json({ ok: true, id });
  } catch (error) { fail(res, error, '[team-inbox note]'); }
});

/**
 * Hand the conversation back to the bot, or take it from it.
 * A person replying pauses the bot by itself (lib/inboxBot.js).
 */
router.post('/api/admin/team-inbox/threads/:id/bot', ...guard, async (req, res) => {
  try {
    const thread = await visibleThread(req, req.params.id);
    const paused = req.body?.paused !== false;
    await pool.query('UPDATE inbox_threads SET bot_paused=?, bot_replies=IF(?, bot_replies, 0) WHERE tenant_id=? AND id=?',
      [paused ? 1 : 0, paused ? 1 : 0, req.tenantId, thread.id]);
    res.json({ ok: true, botPaused: paused });
  } catch (error) { fail(res, error, '[team-inbox bot]'); }
});

/**
 * Who this is: the lead or client behind the conversation, for the panel
 * beside it — status, course, rep, what they paid and still owe.
 */
router.get('/api/admin/team-inbox/threads/:id/contact', ...guard, async (req, res) => {
  try {
    const thread = await visibleThread(req, req.params.id);
    let lead = null; let client = null; let payments = [];
    if (thread.lead_id) {
      [[lead]] = await pool.query(
        `SELECT l.id, l.client_code, l.name, l.phone, l.email, l.status, l.source, l.branch, l.created_at,
                l.assigned_sales_name, l.next_follow_up_date, l.last_contact_note, c.title AS course_title
           FROM leads l LEFT JOIN courses c ON c.id = l.enrolled_course_id AND c.tenant_id = l.tenant_id
          WHERE l.tenant_id=? AND l.id=? LIMIT 1`, [req.tenantId, thread.lead_id]);
    }
    if (thread.subscriber_id) {
      [[client]] = await pool.query(
        `SELECT id, client_code, name, name_ar, phone, email, branch, assigned_sales_name, assigned_cs_name, created_at
           FROM subscribers WHERE tenant_id=? AND id=? LIMIT 1`, [req.tenantId, thread.subscriber_id]);
      [payments] = await pool.query(
        `SELECT p.id, p.date, p.amount, p.currency, p.amount_egp, p.status, p.payment_type,
                COALESCE(c.title, b.title, p.item_title) AS item
           FROM payments p
           LEFT JOIN courses c ON c.id = p.course_id AND c.tenant_id = p.tenant_id
           LEFT JOIN bundles b ON b.id = p.bundle_id AND b.tenant_id = p.tenant_id
          WHERE p.tenant_id=? AND p.subscriber_id=? AND p.deleted_at IS NULL
          ORDER BY p.date DESC LIMIT 5`, [req.tenantId, thread.subscriber_id]);
    }
    const [[totals]] = thread.subscriber_id
      ? await pool.query(
        `SELECT COALESCE(SUM(CASE WHEN status='paid' THEN ${paymentEgpSql('payments')} END),0) AS paid FROM payments
          WHERE tenant_id=? AND subscriber_id=? AND deleted_at IS NULL`, [req.tenantId, thread.subscriber_id])
      : [[{ paid: 0 }]];
    const [[history]] = await pool.query(
      `SELECT COUNT(*) AS messages, MIN(date) AS first_at FROM communications WHERE tenant_id=? AND thread_id=?`,
      [req.tenantId, thread.id]);
    res.json({
      lead, client, payments,
      paidEgp: Number(totals.paid) || 0,
      messages: Number(history.messages) || 0,
      firstContactAt: history.first_at,
    });
  } catch (error) { fail(res, error, '[team-inbox contact]'); }
});

/**
 * How fast the team answers: for every reply that followed a customer
 * message, the time between them — per person, over the last `days` days.
 */
router.get('/api/admin/team-inbox/stats', ...guard, async (req, res) => {
  try {
    const days = Math.min(90, Math.max(1, Number(req.query.days) || 7));
    // Only the conversations the caller may open, and — unless they oversee others (everything, or a branch) — only their own answers
    // among them: how fast a colleague replies is that colleague's work.
    const access = await inboxAccess(req);
    const scope = threadScopeSql(access);
    const scoped = scope.sql ? ` AND ${scope.sql}` : '';
    const [rows] = await pool.query(
      `SELECT x.staff_id, x.by_bot, st.name, COUNT(*) AS replies,
              AVG(TIMESTAMPDIFF(SECOND, x.prev_date, x.date)) AS avg_seconds,
              SUM(TIMESTAMPDIFF(SECOND, x.prev_date, x.date) <= 900) AS within_15m
         FROM (
           SELECT c.staff_id, c.date, c.direction, (c.outcome = 'BOT') AS by_bot,
                  LAG(c.direction) OVER (PARTITION BY c.thread_id ORDER BY c.date) AS prev_direction,
                  LAG(c.date) OVER (PARTITION BY c.thread_id ORDER BY c.date) AS prev_date
             FROM communications c
            JOIN inbox_threads t ON t.id = c.thread_id AND t.tenant_id = c.tenant_id ${THREAD_JOINS}
            WHERE c.tenant_id = ? AND c.thread_id IS NOT NULL AND c.date >= DATE_SUB(NOW(), INTERVAL ? DAY)${scoped}
         ) x
         LEFT JOIN staff st ON st.id = x.staff_id AND st.tenant_id = ?
        WHERE x.direction = 'OUT' AND x.prev_direction = 'IN'${access.wide ? '' : ' AND (x.staff_id = ? OR x.by_bot = 1)'}
        GROUP BY x.staff_id, x.by_bot, st.name
        ORDER BY replies DESC`,
      [req.tenantId, days, ...scope.params, req.tenantId, ...(access.wide ? [] : [me(req) || ''])]);
    const [[waiting]] = await pool.query(
      `SELECT COUNT(*) AS n, MIN(t.last_inbound_at) AS oldest FROM inbox_threads t ${THREAD_JOINS}
        WHERE t.tenant_id=? AND t.status='open' AND t.last_direction='IN'${scoped}`, [req.tenantId, ...scope.params]);
    const [[fresh]] = await pool.query(
      `SELECT COUNT(*) AS n FROM inbox_threads t ${THREAD_JOINS} WHERE t.tenant_id=? AND t.created_at >= DATE_SUB(NOW(), INTERVAL ? DAY)${scoped}`,
      [req.tenantId, days, ...scope.params]);
    const people = rows.map(row => ({
      staffId: row.by_bot ? 'bot' : row.staff_id,
      name: row.by_bot ? '🤖 البوت' : row.staff_id ? row.name || 'موظف' : 'الإدارة',
      replies: Number(row.replies) || 0,
      avgMinutes: row.avg_seconds == null ? null : Math.round(Number(row.avg_seconds) / 6) / 10,
      within15m: Number(row.within_15m) || 0,
    }));
    res.json({ days, people, waitingNow: Number(waiting.n) || 0, oldestWaitingAt: waiting.oldest, newConversations: Number(fresh.n) || 0 });
  } catch (error) { fail(res, error, '[team-inbox stats]'); }
});

/** Saved answers. Everyone on the inbox uses them; whoever wrote one, or a manager, edits it. */
router.get('/api/admin/team-inbox/quick-replies', ...guard, async (req, res) => {
  try {
    const [rows] = await pool.query(
      'SELECT id, title, shortcut, body, created_by FROM inbox_quick_replies WHERE tenant_id=? ORDER BY title LIMIT 300',
      [req.tenantId]);
    res.json(rows);
  } catch (error) { fail(res, error, '[team-inbox quick replies]'); }
});

async function saveQuickReply(req, id) {
  const title = String(req.body?.title || '').trim().slice(0, 120);
  const body = String(req.body?.body || '').trim().slice(0, 4000);
  const shortcut = String(req.body?.shortcut || '').trim().replace(/^\//, '').replace(/\s+/g, '-').toLowerCase().slice(0, 40) || null;
  if (!title || !body) throw refuse(400, 'العنوان والنص مطلوبين');
  if (shortcut) {
    const [[taken]] = await pool.query('SELECT id FROM inbox_quick_replies WHERE tenant_id=? AND shortcut=? AND id<>? LIMIT 1',
      [req.tenantId, shortcut, id || '']);
    if (taken) throw refuse(409, `الاختصار /${shortcut} مستخدم لرد تاني`);
  }
  if (id) {
    const [[row]] = await pool.query('SELECT created_by FROM inbox_quick_replies WHERE tenant_id=? AND id=? LIMIT 1', [req.tenantId, id]);
    if (!row) throw refuse(404, 'الرد مش موجود');
    if (!seesAll(req) && row.created_by && row.created_by !== me(req)) throw refuse(403, 'الرد ده بتاع زميل — المدير بس يعدّله');
    await pool.query('UPDATE inbox_quick_replies SET title=?, shortcut=?, body=? WHERE tenant_id=? AND id=?',
      [title, shortcut, body, req.tenantId, id]);
    return id;
  }
  const newId = uuidv4();
  await pool.query('INSERT INTO inbox_quick_replies (id, tenant_id, title, shortcut, body, created_by) VALUES (?,?,?,?,?,?)',
    [newId, req.tenantId, title, shortcut, body, me(req)]);
  return newId;
}

router.post('/api/admin/team-inbox/quick-replies', ...guard, async (req, res) => {
  try { res.json({ ok: true, id: await saveQuickReply(req, null) }); } catch (error) { fail(res, error, '[team-inbox quick reply save]'); }
});
router.put('/api/admin/team-inbox/quick-replies/:id', ...guard, async (req, res) => {
  try { res.json({ ok: true, id: await saveQuickReply(req, req.params.id) }); } catch (error) { fail(res, error, '[team-inbox quick reply save]'); }
});
router.delete('/api/admin/team-inbox/quick-replies/:id', ...guard, async (req, res) => {
  try {
    const [[row]] = await pool.query('SELECT created_by FROM inbox_quick_replies WHERE tenant_id=? AND id=? LIMIT 1', [req.tenantId, req.params.id]);
    if (!row) throw refuse(404, 'الرد مش موجود');
    if (!seesAll(req) && row.created_by && row.created_by !== me(req)) throw refuse(403, 'الرد ده بتاع زميل — المدير بس يمسحه');
    // Exempt from the delete guard as your own saved reply, and only that: a
    // colleague's or a shared one is the owner's rule again — «شيل من صلاحيات
    // اي شخص غير المدير وليد وحازم ومهاب الحذف اي ما كان» (12 Oct 2026).
    if ((!row.created_by || row.created_by !== me(req)) && !await canDelete(req)) {
      const rights = await resolveDeleteRights(req.tenantId);
      throw refuse(403, refusalMessage(rights.names), REFUSAL_CODE);
    }
    await pool.query('DELETE FROM inbox_quick_replies WHERE tenant_id=? AND id=?', [req.tenantId, req.params.id]);
    res.json({ ok: true });
  } catch (error) { fail(res, error, '[team-inbox quick reply delete]'); }
});

/** Who a conversation can be handed to. */
router.get('/api/admin/team-inbox/agents', ...guard, async (req, res) => {
  try {
    // Only the people who may open the inbox (26 Nov 2026): a conversation handed to anyone else would sit where nobody can read it.
    const rows = await inboxStaff(pool, req.tenantId);
    res.json(rows.map(({ id, name, role }) => ({ id, name, role })).sort((a, b) => String(a.name).localeCompare(String(b.name), 'ar')));
  } catch (error) { fail(res, error, '[team-inbox agents]'); }
});

/**
 * Whether each platform can actually bring messages INTO the inbox. A channel can be «connected» and still receive nothing: Wapilot has no
 * inbound webhook (a company number on it can send, never receive), the official API needs the app secret and the verify token on the
 * server before Meta's webhook can be verified, and Messenger and Instagram need the page token and the page subscribed to the app.
 */
router.get('/api/admin/team-inbox/readiness', ...guard, async (req, res) => {
  try {
    const { listChannels } = require('../lib/messagingChannels');
    const { resolveSecret } = require('../lib/secretResolver');
    const has = name => { try { return Boolean(resolveSecret(name)); } catch { return false; } };
    const list = await listChannels({ tenantId: req.tenantId, ownerStaffId: null });
    const company = kind => {
      const rows = list.filter(channel => channel.kind === kind && channel.is_active === 1);
      return rows.find(channel => channel.is_default === 1) || rows[0] || null;
    };
    const shown = channel => (channel ? { label: channel.label, provider: channel.provider, status: channel.status, displayNumber: channel.display_number || null } : null);
    // The inbox is fed by the official API: when one exists it is the company WhatsApp here, even if the default channel (the one the codes go out from) is another number.
    const receiving = list.filter(channel => channel.kind === 'whatsapp' && channel.is_active === 1 && channel.provider === 'meta');
    const whatsapp = receiving.find(channel => channel.status === 'connected') || receiving[0] || company('whatsapp');
    const page = company('messenger');
    const whatsappReceives = Boolean(whatsapp && ['meta', 'green-api'].includes(whatsapp.provider));
    res.json({
      whatsapp: {
        channel: shown(whatsapp), receives: whatsappReceives,
        webhookSecrets: whatsapp?.provider === 'meta' ? has('WHATSAPP_APP_SECRET') && has('WHATSAPP_WEBHOOK_VERIFY_TOKEN') : null,
        hint: !whatsapp ? 'مفيش رقم واتساب للشركة — ضيف قناة'
          : !whatsappReceives ? 'الرقم ده على Wapilot بيبعت بس ومبيستقبلش رسايل في الصندوق — اربط رقم على واتساب الرسمي (Meta)'
            : whatsapp.status !== 'connected' ? 'القناة مش متصلة — افتح «قنوات المراسلة» واضغط تحقّق' : null,
      },
      messenger: { channel: shown(page), receives: Boolean(page && page.status === 'connected'), hint: !page ? 'مفيش قناة ماسنجر' : page.status !== 'connected' ? 'التوكن محتاج تجديد من «قنوات المراسلة ← تعديل»' : null },
      instagram: {
        channel: shown(page), receives: Boolean(page && page.status === 'connected'),
        hint: 'انستجرام بيشتغل بنفس توكن صفحة الفيسبوك: لازم الحساب يكون مربوط بالصفحة، والتوكن بصلاحية instagram_manage_messages، وحقل messages متفعّل لانستجرام في الـ Webhook',
      },
    });
  } catch (error) { fail(res, error, '[team-inbox readiness]'); }
});

/**
 * «كل واحدة تشوف رسايلها بس واحنا اللي نشوف كله»: who sees which conversation, and whether replies carry the rep's name.
 * Anyone may read it (the screen needs it); only the people who see everything — the owner, the sales manager — change it.
 */
router.get('/api/admin/team-inbox/settings', ...guard, async (req, res) => {
  try {
    res.json({ settings: await teamInboxSettings(req.tenantId), canEdit: seesAll(req) });
  } catch (error) { fail(res, error, '[team-inbox settings]'); }
});

router.put('/api/admin/team-inbox/settings', ...guard, async (req, res) => {
  try {
    if (!seesAll(req)) throw refuse(403, 'إعدادات الصندوق للإدارة بس', 'MANAGERS_ONLY');
    const body = req.body || {};
    const settings = await saveTeamInboxSettings(req.tenantId, {
      repVisibility: body.repVisibility, autoAssign: body.autoAssign, signReplies: body.signReplies,
      // Only when sent: leaving it out keeps the people already named.
      ...(Array.isArray(body.triageStaffIds) ? { triageStaffIds: body.triageStaffIds } : {}),
    }, { actorId: req.user?.uid || req.user?.email || null });
    // Switching the distribution on gives out what is waiting now, or those conversations would stay where no rep can see them.
    const given = settings.autoAssign && body.distributeWaiting !== false
      ? await distributeWaiting(pool, req.tenantId).catch(error => { logger.warn('[team-inbox distribute]', error.message); return 0; })
      : 0;
    res.json({ ok: true, settings, distributed: given });
  } catch (error) { fail(res, error, '[team-inbox settings save]'); }
});

/** The company number's approved templates, for a reply after 24 hours. */
router.get('/api/admin/team-inbox/templates', ...guard, async (req, res) => {
  try {
    const result = await listMetaTemplates(req.tenantId);
    if (!result.ok) {
      return res.json({
        templates: [],
        error: result.reason === 'waba_missing'
          ? 'ضيف «WhatsApp Business Account ID» في بيانات قناة رقم الشركة'
          : SEND_FAILURES[result.reason] || `ميتا رفضت: ${result.reason}`,
      });
    }
    res.json({ templates: result.templates.filter(t => t.usable) });
  } catch (error) { fail(res, error, '[team-inbox templates]'); }
});

module.exports = router;
