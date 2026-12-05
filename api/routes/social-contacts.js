'use strict';
const { isSalesJob } = require('../constants/permissions');
/**
 * «عملاء السوشيال» — a tab of «قاعدة العملاء» for everyone who wrote to the company on Messenger, WhatsApp or Instagram.
 *
 * The first message of a person the system does not know makes a lead for them, so the conversation has a record to hang from (lib/messenger.js,
 * lib/whatsappInbound.js) — but a lead that is hidden from the CRM lists, so that people who only said «hello» do not fill «العملاء المحتملين».
 * This is where they are read. A rep who finds a real prospect adds him: phone, name and course, and the same row becomes a lead of «محلي جديد»
 * (source = the channel he wrote on, assigned to the rep), still on the conversation he started. One row per person: a second row could never hold
 * the same number, and the contact cannot be added twice (social_contact_adds).
 */
const express = require('express');
const router = express.Router();

const logger = require('../lib/logger').child({ module: 'social-contacts' });
const { pool } = require('../lib/db');
const crypto = require('node:crypto');
const { requireAuth, requireAdminOrStaff, requireAnyPermission } = require('../middleware/auth');
const { leadPhoneClause } = require('../lib/leadMatching');
const { clientHoldingPhone, phoneInUse } = require('../lib/phoneDuplicates');
const { phoneProblem, phoneShown, toIdentity, completeForBranch } = require('../lib/phoneNumber');
const { displayName } = require('../lib/socialProfile');
const { getNextClientCode } = require('../lib/mappers');
const { writeAuditEvent } = require('../lib/auditTrail');
const { sanitize } = require('../lib/helpers');
const { isInboxSupervisor } = require('../lib/inboxAccess');
const { hasPermission } = require('../constants/permissions');

// 30 Nov 2026, the owner: «هو زر اضافته للداتا العملاء المحتملين» — the reps who answer the customers add them too, from «العملاء المحتملين» ← «عملاء السوشيال». Whoever holds
// the client database sees every contact as before; a rep of the inbox sees the contacts whose conversation is hers, as the inbox shows her.
const guard = [requireAuth, requireAdminOrStaff, requireAnyPermission('view_client_db', 'use_team_inbox')];
const seesEvery = req => req.isSuperAdmin || hasPermission(req.staffRecord, 'view_client_db') || isInboxSupervisor(req.staffRecord);

/** The lead source each channel's first message gives its contact, and the channel back from it. */
const SOURCE_PLATFORM = { messenger_inbound: 'messenger', instagram_inbound: 'instagram', whatsapp_inbound: 'whatsapp' };
const SOURCES = Object.keys(SOURCE_PLATFORM);
const SOURCE_MARKS = SOURCES.map(() => '?').join(',');

const refuse = (statusCode, error, code) => Object.assign(new Error(error), { statusCode, code });
function fail(res, error, where) {
  if (error?.statusCode) return res.status(error.statusCode).json({ error: error.message, code: error.code, ...error.details });
  logger.error(where, error);
  return res.status(500).json({ error: 'Internal server error' });
}

/**
 * GET /api/admin/social-contacts
 *   platform  whatsapp | messenger | instagram
 *   added     no (default) | yes | all
 *   q         name or number
 */
router.get('/api/admin/social-contacts', ...guard, async (req, res) => {
  try {
    const where = [`l.source IN (${SOURCE_MARKS})`, 'l.deleted_at IS NULL', 'l.merged_into_lead_id IS NULL'];
    const params = [...SOURCES];
    const platform = Object.keys(SOURCE_PLATFORM).find(source => SOURCE_PLATFORM[source] === req.query.platform);
    if (platform) { where.push('l.source = ?'); params.push(platform); }
    if (req.query.added === 'yes') where.push('a.lead_id IS NOT NULL');
    else if (req.query.added !== 'all') where.push('a.lead_id IS NULL');
    const q = String(req.query.q || '').trim().slice(0, 60);
    if (q) {
      const like = `%${q.replace(/[\\%_]/g, m => `\\${m}`)}%`;
      where.push('(l.name LIKE ? OR l.phone LIKE ? OR t.contact_name LIKE ?)');
      params.push(like, like, like);
    }
    if (!seesEvery(req)) { where.push('t.assigned_staff_id = ?'); params.push(req.staffRecord?.id || ''); }
    const limit = Math.min(200, Math.max(1, Number(req.query.limit) || 50));
    const offset = Math.max(0, Number(req.query.offset) || 0);
    const from = `FROM leads l
      LEFT JOIN inbox_threads t ON t.id = (SELECT id FROM inbox_threads WHERE tenant_id = l.tenant_id AND lead_id = l.id ORDER BY last_message_at DESC LIMIT 1)
      LEFT JOIN staff st ON st.id = t.assigned_staff_id AND st.tenant_id = t.tenant_id
      LEFT JOIN social_contact_adds a ON a.tenant_id = l.tenant_id AND a.lead_id = l.id
     WHERE l.tenant_id = ? AND ${where.join(' AND ')}`;
    const [rows] = await pool.query(
      `SELECT l.id, l.name, l.phone, l.source, l.created_at, l.assigned_sales_name,
              t.id AS thread_id, t.platform, t.contact_key, t.contact_name, t.last_preview, t.last_message_at, t.last_direction,
              st.name AS thread_staff_name, a.added_at
         ${from}
        ORDER BY COALESCE(t.last_message_at, l.created_at) DESC LIMIT ? OFFSET ?`,
      [req.tenantId, ...params, limit, offset]);
    const [[total]] = await pool.query(`SELECT COUNT(*) AS n ${from}`, [req.tenantId, ...params]);
    res.json({
      total: Number(total.n) || 0,
      contacts: rows.map(row => {
        const channel = SOURCE_PLATFORM[row.source];
        return {
          id: row.id,
          // The name Meta gave (or the one a rep typed), else the number, else the channel and the end of the id.
          name: displayName({ name: row.name, platform: channel, contactKey: row.contact_key || row.id, phone: row.phone }),
          phone: row.phone || null,
          channel,
          lastMessage: row.last_preview || null,
          lastMessageAt: row.last_message_at || row.created_at,
          lastDirection: row.last_direction || null,
          // The conversation's rep, else the one the lead was handed to.
          assignedTo: row.thread_staff_name || row.assigned_sales_name || null,
          threadId: row.thread_id || null,
          addedAt: row.added_at || null,
        };
      }),
    });
  } catch (error) { fail(res, error, '[social-contacts list]'); }
});

/**
 * POST /api/admin/social-contacts/:id/add   { phone, name, courseId }
 * The contact becomes a lead of «محلي جديد»: shown, typed LEAD_LOCAL_NEW, its source the channel it wrote on, assigned to the rep adding it (a rep
 * who is not in sales leaves it with the rep it already has). A number that is already a client's, or another lead's, is refused naming who holds it.
 */
router.post('/api/admin/social-contacts/:id/add', ...guard, async (req, res) => {
  try {
    if (!seesEvery(req)) {
      const [[mine]] = await pool.query('SELECT id FROM inbox_threads WHERE tenant_id=? AND lead_id=? AND assigned_staff_id=? LIMIT 1', [req.tenantId, req.params.id, req.staffRecord?.id || '']);
      if (!mine) throw refuse(404, 'العميل ده مش موجود في عملاء السوشيال');
    }
    res.json(await addSocialContact(req, req.params.id));
  } catch (error) { fail(res, error, '[social-contacts add]'); }
});

/** The same add from inside the conversation (routes/team-inbox.js), under the inbox's own gate. Throws a refusal with statusCode, code and details. */
async function addSocialContact(req, contactId) {
  let conn;
  let lock = null;
  try {
    const name = sanitize(req.body?.name, 300);
    const courseId = String(req.body?.courseId || '').trim();
    const typed = String(req.body?.phone || '').trim();
    if (!typed) throw refuse(400, 'اكتب رقم العميل');
    const badPhone = phoneProblem(typed, null);
    if (badPhone) throw refuse(400, badPhone.error, badPhone.code);
    if (!name) throw refuse(400, 'اكتب اسم العميل');
    if (!courseId) throw refuse(400, 'اختار الكورس');
    const phone = toIdentity(completeForBranch(typed, null)).slice(0, 30);
    const identity = leadPhoneClause(phone);

    conn = await pool.getConnection();
    // One add per number at a time, as the lead form does: two reps adding the same number cannot both pass the check below.
    lock = `social-add:${crypto.createHash('sha256').update(`${req.tenantId}:${phone}`).digest('hex').slice(0, 40)}`;
    const [[got]] = await conn.query('SELECT GET_LOCK(?,5) AS acquired', [lock]);
    if (Number(got?.acquired) !== 1) { lock = null; throw refuse(409, 'فيه إضافة بنفس الرقم شغالة دلوقتي — جرّب كمان لحظة'); }
    await conn.beginTransaction();

    const [[contact]] = await conn.query(
      `SELECT id, source, client_code, assigned_sales_id, assigned_sales_name, crm_json FROM leads
        WHERE tenant_id=? AND id=? AND source IN (${SOURCE_MARKS}) AND deleted_at IS NULL LIMIT 1 FOR UPDATE`,
      [req.tenantId, contactId, ...SOURCES]);
    if (!contact) throw refuse(404, 'العميل ده مش موجود في عملاء السوشيال');
    const [[done]] = await conn.query('SELECT added_at FROM social_contact_adds WHERE tenant_id=? AND lead_id=? LIMIT 1', [req.tenantId, contact.id]);
    if (done) throw refuse(409, 'العميل ده اتضاف قبل كده', 'ALREADY_ADDED');

    const client = await clientHoldingPhone(conn, { tenantId: req.tenantId, phones: [phone] });
    if (client) throw Object.assign(refuse(409, phoneInUse(client).body.error, 'PHONE_IN_USE'), { details: { type: 'subscriber', existingId: client.id } });
    const [[holder]] = await conn.query(
      `SELECT id, name FROM leads WHERE tenant_id=? AND id<>? AND merged_into_lead_id IS NULL AND deleted_at IS NULL AND ${identity.sql} LIMIT 1`,
      [req.tenantId, contact.id, ...identity.params]);
    if (holder) {
      throw Object.assign(refuse(409, `رقم الهاتف ${phoneShown(phone)} مسجل بالفعل لليد ${holder.name || ''}`, 'PHONE_IN_USE'), { details: { type: 'lead', existingId: holder.id } });
    }

    const [[course]] = await conn.query('SELECT id FROM courses WHERE tenant_id=? AND id=? AND deleted_at IS NULL LIMIT 1', [req.tenantId, courseId]);
    if (!course) throw refuse(404, 'الكورس مش موجود');

    const staffId = req.staffRecord?.id || null;
    const inSales = isSalesJob(req.staffRecord?.role);
    const repId = inSales || !contact.assigned_sales_id ? staffId : contact.assigned_sales_id;
    const repName = repId === staffId ? (req.staffRecord?.name || null) : contact.assigned_sales_name;
    let crm = {};
    try { crm = JSON.parse(contact.crm_json || '{}') || {}; } catch { crm = {}; }
    Object.assign(crm, { clientType: 'LEAD_LOCAL_NEW', interestedCourseIds: [courseId], assignedSalesId: repId, assignedSalesName: repName });
    const code = contact.client_code || await getNextClientCode(conn, req.tenantId).catch(() => null);

    await conn.query(
      `UPDATE leads SET name=?, phone=?, hidden=0, status='new', client_type='LEAD_LOCAL_NEW', interested_course_ids_json=?,
              assigned_sales_id=?, assigned_sales_name=?, client_code=COALESCE(client_code, ?), crm_json=?, updated_at=NOW()
        WHERE tenant_id=? AND id=?`,
      [name, phone, JSON.stringify([courseId]), repId, repName, code, JSON.stringify(crm), req.tenantId, contact.id]);
    await conn.query('INSERT INTO social_contact_adds (tenant_id, lead_id, added_by) VALUES (?,?,?)', [req.tenantId, contact.id, staffId]);
    await conn.query('UPDATE inbox_threads SET contact_name=? WHERE tenant_id=? AND lead_id=?', [name, req.tenantId, contact.id]);
    await writeAuditEvent({
      action: 'social_contact.added', entityType: 'lead', entityId: contact.id, severity: 'info',
      metadata: { channel: SOURCE_PLATFORM[contact.source], courseId, assignedTo: repId }, req, db: conn,
    });
    await conn.commit();
    return { ok: true, leadId: contact.id, assignedTo: repName };
  } catch (error) {
    if (conn) await conn.rollback().catch(() => {});
    throw error;
  } finally {
    if (conn) {
      if (lock) await conn.query('SELECT RELEASE_LOCK(?)', [lock]).catch(() => {});
      conn.release();
    }
  }
}

module.exports = router;
module.exports.addSocialContact = addSocialContact;
module.exports.SOURCE_PLATFORM = SOURCE_PLATFORM;
