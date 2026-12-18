'use strict';
/**
 * Leads at «converted» with no live client behind them (the reconcile check converted_leads_without_subscriber).
 *
 * «converted» means a customer exists. A lead left there with none is out of every sales list and the check raises it every day (3 of them on 15–17 Dec
 * 2026). The doors that made them are shut (lib/leadState.js transitionLead wants a live client, a merged file counts through the one it went into); this
 * repairs the ones already made, from the admin screen («المالية ← المطابقة», routes/integrity-repair.js) or the command line
 * (tools/fix-converted-leads-without-client.cjs). Each lead gets one of:
 *   link    exactly one live client with the lead's phone (last 10 digits) or email, and no lead of its own: the client takes the lead
 *   reopen  no live client at all: the lead goes back to where it stood before converting (lead_timeline), as archiving a client does
 *   skip    anything that needs a person: several possible clients, or the one found already has another lead
 * Run twice, it changes nothing the second time: each lead is decided again inside its own transaction.
 */
const fs = require('fs');
const path = require('path');
const { LIVE_SUBSCRIBER_FOR_LEAD } = require('./reconcileChecks');
const { LEAD_STATUSES, transitionLead } = require('./leadState');

const digits = value => String(value || '').replace(/\D/g, '').slice(-10);

/** What one lead calls for: { action: 'link', subscriberId, clientName } | { action: 'reopen', toStatus } | { action: 'skip', reason }. */
async function decide(db, tenantId, lead) {
  const phone = digits(lead.phone);
  const email = String(lead.email || '').trim().toLowerCase();
  const [candidates] = (phone.length >= 8 || email)
    ? await db.query(
      `SELECT id, name, client_code, lead_id FROM subscribers
        WHERE tenant_id=? AND deleted_at IS NULL
          AND ((? <> '' AND RIGHT(REGEXP_REPLACE(COALESCE(phone,''),'[^0-9]',''),10)=?)
            OR (? <> '' AND RIGHT(REGEXP_REPLACE(COALESCE(phone2,''),'[^0-9]',''),10)=?)
            OR (? <> '' AND LOWER(TRIM(email))=?))
        LIMIT 5`,
      [tenantId, phone.length >= 8 ? phone : '', phone, phone.length >= 8 ? phone : '', phone, email, email])
    : [[]];
  if (candidates.length > 1) return { action: 'skip', reason: `فيه ${candidates.length} عملاء ممكن يكونوا هو — محتاج قرار` };
  if (candidates.length === 1) {
    const [client] = candidates;
    if (client.lead_id && client.lead_id !== lead.id) return { action: 'skip', reason: `العميل ${client.client_code || client.name || client.id} مربوط بليد تاني — محتاج قرار` };
    return { action: 'link', subscriberId: client.id, clientName: client.name || null, clientCode: client.client_code || null };
  }
  const [[before]] = await db.query(
    `SELECT JSON_UNQUOTE(JSON_EXTRACT(meta_json,'$.from')) AS status FROM lead_timeline
      WHERE tenant_id=? AND lead_id=? AND event_type='status_changed' AND JSON_UNQUOTE(JSON_EXTRACT(meta_json,'$.to'))='converted'
      ORDER BY at DESC LIMIT 1`, [tenantId, lead.id]);
  return { action: 'reopen', toStatus: LEAD_STATUSES.has(before?.status) && before.status !== 'converted' ? before.status : 'new' };
}

/** Every converted lead with no live client, each with what it calls for. `ids` narrows to those leads. */
async function plan(db, tenantId, ids = null) {
  const [leads] = await db.query(
    `SELECT l.id, l.name, l.phone, l.email, l.client_code, l.updated_at FROM leads l
      WHERE l.tenant_id=? AND l.status='converted' AND l.hidden=0 AND NOT ${LIVE_SUBSCRIBER_FOR_LEAD}
      ${ids ? `AND l.id IN (${ids.map(() => '?').join(',')})` : ''} ORDER BY l.updated_at`, [tenantId, ...(ids || [])]);
  const out = [];
  for (const lead of leads) out.push({ lead, ...await decide(db, tenantId, lead) });
  return out;
}

const ACTION_LABEL = { link: 'يتربط بالعميل', reopen: 'يرجع للمتابعة', skip: 'محتاج قرار' };

/** The plan as the screen shows it. */
function describe(rows) {
  return rows.map(row => ({
    leadId: row.lead.id,
    name: row.lead.name || null,
    clientCode: row.lead.client_code || null,
    action: row.action,
    actionLabel: ACTION_LABEL[row.action],
    subscriberId: row.subscriberId || null,
    clientName: row.clientName || null,
    toStatus: row.toStatus || null,
    reason: row.reason || null,
  }));
}

/** Repairs exactly the given leads, after a backup file. Refuses without `ids`. Returns { done: [leadId], skipped: [{ leadId, reason }], backup }. */
async function apply(pool, tenantId, ids, { backupDir = process.cwd(), log = () => {}, actor = 'fix-converted-leads' } = {}) {
  if (!Array.isArray(ids) || !ids.length) throw Object.assign(new Error('حدد الليدز اللي هتتصلح'), { statusCode: 400 });
  const planned = (await plan(pool, tenantId, ids)).filter(row => row.action !== 'skip');
  if (!planned.length) return { done: [], skipped: [], backup: null };
  fs.mkdirSync(backupDir, { recursive: true });
  const file = path.join(backupDir, `converted-leads-without-client-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  const subscriberIds = planned.filter(row => row.subscriberId).map(row => row.subscriberId);
  const [subscribers] = subscriberIds.length
    ? await pool.query(`SELECT id, lead_id FROM subscribers WHERE tenant_id=? AND id IN (${subscriberIds.map(() => '?').join(',')})`, [tenantId, ...subscriberIds])
    : [[]];
  fs.writeFileSync(file, JSON.stringify({ planned, subscribers }, null, 2));
  log(`backup: ${file}`);
  const done = [];
  const skipped = [];
  for (const { lead } of planned) {
    const conn = await pool.getConnection();
    try {
      await conn.beginTransaction();
      await conn.query('SELECT id FROM leads WHERE id=? AND tenant_id=? FOR UPDATE', [lead.id, tenantId]);
      const [[still]] = await conn.query(`SELECT l.id FROM leads l WHERE l.id=? AND l.tenant_id=? AND l.status='converted' AND NOT ${LIVE_SUBSCRIBER_FOR_LEAD}`, [lead.id, tenantId]);
      const now = still ? await decide(conn, tenantId, lead) : { action: 'skip', reason: 'اتصلح خلاص' };
      if (now.action === 'link') {
        await conn.query("UPDATE subscribers SET lead_id=?, updated_at=NOW() WHERE id=? AND tenant_id=? AND (lead_id IS NULL OR lead_id='')", [lead.id, now.subscriberId, tenantId]);
      } else if (now.action === 'reopen') {
        await transitionLead({
          tenantId, leadId: lead.id, toStatus: now.toStatus, actor, db: conn, force: true, includeHidden: true,
          reason: 'Converted lead with no live client — back in the pipeline', metadata: { repair: 'converted_leads_without_subscriber' },
        });
      } else {
        await conn.rollback(); skipped.push({ leadId: lead.id, reason: now.reason }); log(`${lead.id}: ${now.reason}`); continue;
      }
      await conn.commit();
      done.push(lead.id);
      log(`${lead.id}: ${now.action}`);
    } catch (error) {
      await conn.rollback().catch(() => {});
      skipped.push({ leadId: lead.id, reason: `فشل: ${error.message}` });
      log(`${lead.id}: FAILED ${error.message}`);
    } finally { conn.release(); }
  }
  return { done, skipped, backup: file };
}

module.exports = { decide, plan, describe, apply, digits };
