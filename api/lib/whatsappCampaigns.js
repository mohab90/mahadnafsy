'use strict';
/**
 * WhatsApp marketing campaigns.
 *
 * Three rules drive the whole design, and each one is a way campaigns go wrong:
 *
 *   Pace it.       An email provider takes 10,000 messages at once. A WhatsApp
 *                  number that does the same gets banned, and if it is a rep's
 *                  personal number, that is their own phone. Delivery is
 *                  staggered across the outbox's sendAt rather than dumped.
 *
 *   Send it once.  The same person is often both a lead and a subscriber. Two
 *                  copies of a marketing message reads as spam to the customer
 *                  and costs the number its reputation, so recipients are
 *                  deduplicated by dialable number, not by record id.
 *
 *   Respect no.    Anyone who unsubscribed is dropped before the queue, and the
 *                  reason is recorded so "why didn't Ahmed get it?" has an
 *                  answer that is not "we don't know".
 */
const { pool } = require('./db');
const { uuidv4 } = require('./id');
const { toDialable } = require('./phoneNumber');
const { filterSuppressed } = require('./marketingConsent');
const outbox = require('./outbox');
const logger = require('./logger');
const channelsLib = require('./messagingChannels');
const { readSenders } = require('./paymentConfirmedWhatsApp');
const { leadBranchFor } = require('./branches');

// Above this a campaign is a data-export problem, not a message. The cap also
// bounds the memory this holds while building the audience.
const MAX_RECIPIENTS = Number(process.env.WA_CAMPAIGN_MAX_RECIPIENTS || 20000);
const MIN_THROTTLE = 1;
const MAX_THROTTLE = 600;

/**
 * Fill {{name}}-style placeholders.
 *
 * Unknown placeholders collapse to an empty string rather than being left as
 * literal braces: a customer receiving "أهلاً {{name}}" is worse than one
 * receiving "أهلاً".
 */
function renderTemplate(template, values = {}) {
  return String(template || '').replace(/\{\{\s*(\w+)\s*\}\}/g, (_, key) => {
    const value = values[key];
    return value === undefined || value === null ? '' : String(value);
  }).trim();
}

/** What a campaign can say about one person. */
function personValues(person) {
  return { name: person.name || '', clientCode: person.client_code || '', status: person.status || '' };
}

/**
 * The approved Meta template this campaign sends, filled for one person, or
 * null for a plain-text campaign. template_params_json holds what fills {{1}},
 * {{2}}… in order, each itself written with {{name}}-style placeholders.
 */
function templateFor(campaign, person) {
  if (!campaign.template_name) return null;
  let params = [];
  try { params = JSON.parse(campaign.template_params_json || '[]'); } catch { params = []; }
  const values = personValues(person);
  return {
    name: campaign.template_name,
    language: campaign.template_language || 'ar',
    params: (Array.isArray(params) ? params : []).map(param => renderTemplate(param, values) || '-'),
  };
}

/** The placeholders a template actually uses — for the composer's preview. */
function templateVariables(template) {
  return [...new Set([...String(template || '').matchAll(/\{\{\s*(\w+)\s*\}\}/g)].map(m => m[1]))];
}

/**
 * Build the recipient list.
 *
 * Returns everyone the campaign *would* address, already deduplicated by
 * dialable number and annotated with why anyone was dropped. Nothing is queued
 * here — the composer calls this for a dry run and the sender reuses it, so the
 * preview and the send can never disagree.
 */
async function buildAudience({ tenantId, audience, filter = {}, limit = MAX_RECIPIENTS }, db = pool) {
  const cap = Math.min(Number(limit) || MAX_RECIPIENTS, MAX_RECIPIENTS);
  const collected = [];
  const skipped = [];

  const wantLeads = audience === 'leads' || audience === 'all' || audience === 'segment';
  const wantSubscribers = audience === 'subscribers' || audience === 'all';

  if (wantLeads) {
    const where = ["l.tenant_id=?", "l.hidden=0", "l.phone IS NOT NULL", "l.phone<>''"];
    const params = [tenantId];
    // Segment filters are whitelisted one by one; a free-form filter here would
    // be a SQL injection surface reachable from the campaign composer.
    if (filter.status) { where.push('l.status=?'); params.push(String(filter.status)); }
    if (filter.source) { where.push('l.source=?'); params.push(String(filter.source)); }
    // A lead's branch is its own `branch` (lib/branches.js leadBranchFor), the one the lead lists show it under.
    if (filter.branchId) { where.push('l.branch=?'); params.push(leadBranchFor(String(filter.branchId))); }
    if (filter.assignedSalesId) { where.push('l.assigned_sales_id=?'); params.push(String(filter.assignedSalesId)); }
    if (filter.createdAfter) { where.push('l.created_at >= ?'); params.push(String(filter.createdAfter)); }
    params.push(cap);
    const [rows] = await db.query(
      `SELECT l.id, l.name, l.phone, l.client_code, l.status
         FROM leads l WHERE ${where.join(' AND ')}
        ORDER BY l.created_at DESC LIMIT ?`,
      params
    );
    collected.push(...rows.map(r => ({ ...r, subjectType: 'lead' })));
  }

  if (wantSubscribers) {
    const where = ["s.tenant_id=?", 's.deleted_at IS NULL', 's.is_active=1', 's.phone IS NOT NULL', "s.phone<>''"];
    const params = [tenantId];
    if (filter.branchId) { where.push('s.branch_id=?'); params.push(String(filter.branchId)); }
    // Everyone enrolled in one course: the audience for its next level.
    if (filter.courseId) {
      where.push('EXISTS (SELECT 1 FROM enrollments e WHERE e.tenant_id=s.tenant_id AND e.subscriber_id=s.id AND e.course_id=?)');
      params.push(String(filter.courseId));
    }
    params.push(cap);
    const [rows] = await db.query(
      `SELECT s.id, s.name, s.phone, s.client_code
         FROM subscribers s WHERE ${where.join(' AND ')}
        ORDER BY s.created_at DESC LIMIT ?`,
      params
    );
    collected.push(...rows.map(r => ({ ...r, subjectType: 'subscriber' })));
  }

  if (audience === 'manual' && Array.isArray(filter.phones)) {
    collected.push(...filter.phones.slice(0, cap).map(phone => ({
      id: null, name: null, phone: String(phone), subjectType: 'manual',
    })));
  }

  // ── Dedupe by the address, not the record ──────────────────────────────────
  // A person who is both a lead and a subscriber has two rows and one phone.
  // Subscribers win: they are the record with the better name and history.
  const byNumber = new Map();
  for (const person of collected) {
    const dialable = toDialable(person.phone);
    if (!dialable) {
      skipped.push({ ...person, reason: 'رقم غير صالح للإرسال' });
      continue;
    }
    const existing = byNumber.get(dialable);
    if (existing) {
      if (existing.subjectType !== 'subscriber' && person.subjectType === 'subscriber') {
        byNumber.set(dialable, { ...person, dialable });
      }
      continue;
    }
    byNumber.set(dialable, { ...person, dialable });
  }

  let recipients = [...byNumber.values()];

  // ── Consent ────────────────────────────────────────────────────────────────
  const allowed = await filterSuppressed(tenantId, 'whatsapp', recipients, 'dialable', db)
    .catch(error => {
      // Failing open here would message people who explicitly opted out, which
      // is the one failure mode that is worse than sending nothing.
      logger.error('[wa-campaign] consent check failed — refusing to send', error.message);
      throw Object.assign(new Error('تعذّر التحقق من قائمة إلغاء الاشتراك — لم يتم الإرسال'), { statusCode: 503 });
    });
  const allowedSet = new Set(allowed.map(r => r.dialable));
  for (const person of recipients) {
    if (!allowedSet.has(person.dialable)) skipped.push({ ...person, reason: 'ألغى الاشتراك' });
  }
  recipients = recipients.filter(person => allowedSet.has(person.dialable));

  return {
    recipients: recipients.slice(0, cap),
    skipped,
    capReached: recipients.length > cap,
    total: recipients.length,
  };
}

// ── The number a campaign goes from (23 Nov 2026) ───────────────────────────────
// Only a company number: customer service's, Dokki's, or another the company has connected — never a rep's own WhatsApp. A campaign
// that names none goes from customer service's number, or from Dokki's when its audience is Dokki's branch.
const DOKKI_BRANCH_ID = 'branch-daqqi';
const refuse = message => Object.assign(new Error(message), { statusCode: 409 });

/** The channel, when it is a company WhatsApp number (and, unless `connected` is false, switched on and connected); otherwise a refusal in Arabic. */
async function assertCompanyChannel(tenantId, channelId, { connected = true } = {}, db = pool) {
  const channel = await channelsLib.getChannelById(tenantId, channelId, db);
  if (!channel || channel.kind !== 'whatsapp' || channel.owner_staff_id) {
    throw refuse('الحملات بتتبعت من أرقام الشركة بس (خدمة العملاء أو الدقي أو رقم شركة تاني) — مش من رقم موظف');
  }
  if (connected && (!channel.is_active || channel.status !== 'connected')) throw refuse('رقم الإرسال المختار غير متصل — اختبره من «قنوات المراسلة» أو اختار رقم تاني');
  return channel;
}

const isDokkiAudience = filter => filter?.branchId === DOKKI_BRANCH_ID;

/** The number a campaign goes from: the one it names, else by its audience (Dokki's branch: Dokki's number; anyone else: customer service's); null: the company's default channel. */
async function resolveCampaignChannel({ tenantId, channelId = null, filter = {} }, db = pool) {
  if (channelId) return channelId;
  const senders = await readSenders(tenantId, db);
  return (isDokkiAudience(filter) ? senders.dokkiChannelId : senders.customerServiceChannelId) || null;
}

/**
 * Queue a campaign.
 *
 * Every message goes through the outbox, so retries, dedupe and delivery
 * receipts are the ones already in use everywhere else rather than a second
 * mechanism that has to be maintained in parallel.
 */
async function queueCampaign({ tenantId, campaign, recipients, channelId = null }, db = pool) {
  // Refused before anything is queued, whoever calls: a rep's number or a disconnected one never carries a campaign.
  if (channelId) await assertCompanyChannel(tenantId, channelId, {}, db);
  const perMinute = Math.max(MIN_THROTTLE, Math.min(Number(campaign.throttle_per_minute) || 60, MAX_THROTTLE));
  const gapMs = Math.ceil(60000 / perMinute);
  const startAt = campaign.scheduled_at ? new Date(campaign.scheduled_at).getTime() : Date.now();

  let queued = 0;
  for (const [index, person] of recipients.entries()) {
    const message = renderTemplate(campaign.message_template, personValues(person));
    if (!message) continue;   // an empty render would send a blank message
    const template = templateFor(campaign, person);

    const recipientId = uuidv4();
    const outboxId = await outbox.enqueue({
      channel: 'whatsapp',
      recipient: person.dialable,
      payload: { message, ...(template ? { template } : {}), channelId, campaignId: campaign.id, category: 'broadcast' },
      channelId,
      tenantId,
      // The stagger IS the throttle.
      sendAt: startAt + index * gapMs,
      // One send per person per campaign, enforced by the outbox's own unique
      // index — a double-clicked "send" cannot produce two blasts.
      dedupeKey: `wacamp:${campaign.id}:${person.dialable}`,
      refType: 'whatsapp_campaign',
      refId: campaign.id,
    }, db).catch(error => {
      logger.warn('[wa-campaign] enqueue failed', { campaign: campaign.id, err: error.message });
      return null;
    });

    await db.query(
      `INSERT IGNORE INTO whatsapp_campaign_recipients
         (id, tenant_id, campaign_id, subject_type, subject_id, phone, name, status, outbox_id)
       VALUES (?,?,?,?,?,?,?,?,?)`,
      [recipientId, tenantId, campaign.id, person.subjectType, person.id || null,
       person.dialable, person.name || null, outboxId ? 'queued' : 'failed', outboxId || null]
    );
    if (outboxId) queued++;
  }

  return { queued, estimatedMinutes: Math.ceil(recipients.length / perMinute) };
}

/** Record why people were left out, so the question can be answered later. */
async function recordSkipped({ tenantId, campaignId, skipped }, db = pool) {
  for (const person of skipped) {
    const dialable = toDialable(person.phone) || String(person.phone || '').slice(0, 32);
    if (!dialable) continue;
    await db.query(
      `INSERT IGNORE INTO whatsapp_campaign_recipients
         (id, tenant_id, campaign_id, subject_type, subject_id, phone, name, status, skip_reason)
       VALUES (?,?,?,?,?,?,?, 'skipped', ?)`,
      [uuidv4(), tenantId, campaignId, person.subjectType || 'manual', person.id || null,
       dialable, person.name || null, String(person.reason || '').slice(0, 120)]
    ).catch(() => {});
  }
}

// ── Every recipient, a page at a time (18 Nov 2026) ─────────────────────────────
// buildAudience reads at most MAX_RECIPIENTS (20,000) rows, newest first: a campaign to «كل الليدز» (550,000 on production) reached the newest
// 20,000 and nobody said so. The send now walks the whole audience in pages: the first page is queued with the click, and
// continueQueuedCampaigns (every minute) queues the next page while the queue is less than LEAD_MINUTES ahead of the pace, so the outbox
// never holds the whole audience at once and the pace is the campaign's own. Clients come before leads, so a person who is both is the client.
const PAGE_SIZE = 2000;
const LEAD_MINUTES = 30;

/** The whitelisted filters of one population, as a WHERE (the same as buildAudience). */
function audienceWhere(kind, tenantId, filter = {}) {
  if (kind === 'subscriber') {
    const where = ['s.tenant_id=?', 's.deleted_at IS NULL', 's.is_active=1', 's.phone IS NOT NULL', "s.phone<>''"];
    const params = [tenantId];
    if (filter.branchId) { where.push('s.branch_id=?'); params.push(String(filter.branchId)); }
    if (filter.courseId) {
      where.push('EXISTS (SELECT 1 FROM enrollments e WHERE e.tenant_id=s.tenant_id AND e.subscriber_id=s.id AND e.course_id=?)');
      params.push(String(filter.courseId));
    }
    return { table: 'subscribers s', alias: 's', columns: 's.id, s.name, s.phone, s.client_code, s.created_at', where, params };
  }
  const where = ['l.tenant_id=?', 'l.hidden=0', 'l.phone IS NOT NULL', "l.phone<>''"];
  const params = [tenantId];
  if (filter.status) { where.push('l.status=?'); params.push(String(filter.status)); }
  if (filter.source) { where.push('l.source=?'); params.push(String(filter.source)); }
  if (filter.branchId) { where.push('l.branch=?'); params.push(leadBranchFor(String(filter.branchId))); }
  if (filter.assignedSalesId) { where.push('l.assigned_sales_id=?'); params.push(String(filter.assignedSalesId)); }
  if (filter.createdAfter) { where.push('l.created_at >= ?'); params.push(String(filter.createdAfter)); }
  return { table: 'leads l', alias: 'l', columns: 'l.id, l.name, l.phone, l.client_code, l.status, l.created_at', where, params };
}

/** The populations of an audience, in the order they are walked (clients first). */
function phasesOf(audience) {
  if (audience === 'subscribers') return ['subscriber'];
  if (audience === 'all') return ['subscriber', 'lead'];
  if (audience === 'leads' || audience === 'segment') return ['lead'];
  return [];
}

/** How many rows the audience has before the duplicates and the opt-outs are taken out — for the preview. */
async function countAudience({ tenantId, audience, filter = {} }, db = pool) {
  let total = 0;
  for (const kind of phasesOf(audience)) {
    const q = audienceWhere(kind, tenantId, filter);
    const [[row]] = await db.query(`SELECT COUNT(*) AS n FROM ${q.table} WHERE ${q.where.join(' AND ')}`, q.params);
    total += Number(row.n) || 0;
  }
  if (audience === 'manual' && Array.isArray(filter.phones)) total += filter.phones.length;
  return total;
}

/** A cursor is «phase|created_at|id»; null = from the start. */
const parseCursor = cursor => {
  const [phase, at, id] = String(cursor || '').split('|');
  return phase ? { phase, at: at || null, id: id || null } : null;
};

/** One page of people after `cursor`, and the cursor after it (null at the end). */
async function audiencePage({ tenantId, audience, filter = {}, cursor = null, pageSize = PAGE_SIZE }, db = pool) {
  if (audience === 'manual') {
    const from = Number(parseCursor(cursor)?.at) || 0;
    const phones = Array.isArray(filter.phones) ? filter.phones : [];
    const people = phones.slice(from, from + pageSize).map(phone => ({ id: null, name: null, phone: String(phone), subjectType: 'manual' }));
    return { people, nextCursor: from + pageSize < phones.length ? `manual|${from + pageSize}|` : null };
  }
  const phases = phasesOf(audience);
  let at = parseCursor(cursor) || { phase: phases[0], at: null, id: null };
  for (let index = phases.indexOf(at.phase); index >= 0 && index < phases.length; index += 1) {
    const kind = phases[index];
    if (kind !== at.phase) at = { phase: kind, at: null, id: null };
    const q = audienceWhere(kind, tenantId, filter);
    const where = [...q.where];
    const params = [...q.params];
    if (at.at) { where.push(`(${q.alias}.created_at < ? OR (${q.alias}.created_at = ? AND ${q.alias}.id < ?))`); params.push(at.at, at.at, at.id); }
    const [rows] = await db.query(
      `SELECT ${q.columns} FROM ${q.table} WHERE ${where.join(' AND ')} ORDER BY ${q.alias}.created_at DESC, ${q.alias}.id DESC LIMIT ?`,
      [...params, pageSize]);
    if (!rows.length) continue;
    const last = rows[rows.length - 1];
    const lastAt = last.created_at instanceof Date ? last.created_at.toISOString().slice(0, 19).replace('T', ' ') : String(last.created_at);
    const more = rows.length === pageSize || index < phases.length - 1;
    return { people: rows.map(r => ({ ...r, subjectType: kind })), nextCursor: more ? `${kind}|${lastAt}|${last.id}` : null };
  }
  return { people: [], nextCursor: null };
}

/**
 * Queue one page of a campaign: drop bad numbers, numbers already in this campaign (a client who is also a lead) and opt-outs, then queue
 * the rest after the last message already queued. Returns how many were queued and skipped, and where the walk stands.
 */
async function queueCampaignPage({ tenantId, campaign, cursor = null, pageSize = PAGE_SIZE, channelId = null }, db = pool) {
  const { people, nextCursor } = await audiencePage({ tenantId, audience: campaign.audience, filter: campaign.filter || {}, cursor, pageSize }, db);
  const skipped = [];
  const byNumber = new Map();
  for (const person of people) {
    const dialable = toDialable(person.phone);
    if (!dialable) { skipped.push({ ...person, reason: 'رقم غير صالح للإرسال' }); continue; }
    if (!byNumber.has(dialable)) byNumber.set(dialable, { ...person, dialable });
  }
  let recipients = [...byNumber.values()];
  if (recipients.length) {
    const [already] = await db.query(
      'SELECT phone FROM whatsapp_campaign_recipients WHERE tenant_id=? AND campaign_id=? AND phone IN (?)',
      [tenantId, campaign.id, recipients.map(person => person.dialable)]);
    const seen = new Set(already.map(row => row.phone));
    recipients = recipients.filter(person => !seen.has(person.dialable));
  }
  const allowed = await filterSuppressed(tenantId, 'whatsapp', recipients, 'dialable', db)
    .catch(error => {
      logger.error('[wa-campaign] consent check failed — refusing to send', error.message);
      throw Object.assign(new Error('تعذّر التحقق من قائمة إلغاء الاشتراك — لم يتم الإرسال'), { statusCode: 503 });
    });
  const allowedSet = new Set(allowed.map(r => r.dialable));
  for (const person of recipients) if (!allowedSet.has(person.dialable)) skipped.push({ ...person, reason: 'ألغى الاشتراك' });
  recipients = recipients.filter(person => allowedSet.has(person.dialable));

  // After the last message this campaign already has waiting: the pace runs on across pages.
  const [[tail]] = await db.query(
    "SELECT MAX(next_attempt_at) AS last FROM message_outbox WHERE tenant_id=? AND ref_type='whatsapp_campaign' AND ref_id=?",
    [tenantId, campaign.id]);
  const perMinute = Math.max(MIN_THROTTLE, Math.min(Number(campaign.throttle_per_minute) || 60, MAX_THROTTLE));
  const gapMs = Math.ceil(60000 / perMinute);
  const last = tail?.last ? new Date(tail.last).getTime() + gapMs : 0;
  const startAt = Math.max(last, campaign.scheduled_at ? new Date(campaign.scheduled_at).getTime() : 0, Date.now());
  const { queued } = await queueCampaign({ tenantId, campaign: { ...campaign, scheduled_at: new Date(startAt) }, recipients, channelId }, db);
  await recordSkipped({ tenantId, campaignId: campaign.id, skipped }, db);
  return { queued, skipped: skipped.length, nextCursor, perMinute };
}

/**
 * Every minute: each campaign whose audience is not all queued gets its next page, when its queue runs out within LEAD_MINUTES.
 * The cursor is moved with a compare-and-set, so two processes never queue the same page twice.
 */
async function continueQueuedCampaigns(db = pool) {
  const [rows] = await db.query(
    `SELECT c.id, c.tenant_id, c.message_template, c.channel_id, c.audience, c.audience_filter, c.throttle_per_minute, c.status, c.scheduled_at,
            c.template_name, c.template_language, c.template_params_json, c.audience_cursor,
            (SELECT MAX(o.next_attempt_at) FROM message_outbox o WHERE o.tenant_id=c.tenant_id AND o.ref_type='whatsapp_campaign' AND o.ref_id=c.id) AS last_send_at
       FROM whatsapp_campaigns c
      WHERE c.audience_done = 0 AND c.status IN ('sending','scheduled')`);
  let pages = 0;
  for (const row of rows) {
    if (row.last_send_at && new Date(row.last_send_at).getTime() - Date.now() > LEAD_MINUTES * 60 * 1000) continue;
    // Claimed first: the cursor moves to a marker no other process will match, so a page is never queued twice.
    const claim = `${row.audience_cursor || ''}#${uuidv4()}`;
    const [claimed] = await db.query(
      'UPDATE whatsapp_campaigns SET audience_cursor=? WHERE id=? AND tenant_id=? AND audience_done=0 AND audience_cursor <=> ?',
      [claim, row.id, row.tenant_id, row.audience_cursor]);
    if (!claimed.affectedRows) continue;
    let filter = {};
    try { filter = JSON.parse(row.audience_filter || '{}') || {}; } catch { filter = {}; }
    try {
      const page = await queueCampaignPage({ tenantId: row.tenant_id, campaign: { ...row, filter }, cursor: row.audience_cursor, channelId: row.channel_id }, db);
      await db.query(
        `UPDATE whatsapp_campaigns SET audience_cursor=?, audience_done=?, recipient_count=recipient_count+?, skipped_count=skipped_count+?
          WHERE id=? AND tenant_id=? AND audience_cursor=?`,
        [page.nextCursor, page.nextCursor ? 0 : 1, page.queued, page.skipped, row.id, row.tenant_id, claim]);
      // The last page queued nobody new and nothing is waiting: the outbox will not finish it, so it is finished here.
      if (!page.nextCursor) {
        await db.query(
          `UPDATE whatsapp_campaigns c SET c.status='sent', c.sent_at=COALESCE(c.sent_at, NOW())
            WHERE c.id=? AND c.tenant_id=? AND c.status='sending'
              AND NOT EXISTS (SELECT 1 FROM message_outbox o WHERE o.tenant_id=c.tenant_id AND o.ref_type='whatsapp_campaign' AND o.ref_id=c.id
                                AND o.status IN ('pending','processing','failed'))`, [row.id, row.tenant_id]);
      }
      pages += 1;
    } catch (error) {
      // Released, to be tried again on the next tick.
      await db.query('UPDATE whatsapp_campaigns SET audience_cursor=? WHERE id=? AND tenant_id=? AND audience_cursor=?',
        [row.audience_cursor, row.id, row.tenant_id, claim]).catch(() => {});
      logger.warn('[wa-campaign] next page failed', { campaign: row.id, err: error.message });
    }
  }
  return pages;
}

module.exports = {
  PAGE_SIZE,
  countAudience,
  audiencePage,
  queueCampaignPage,
  continueQueuedCampaigns,
  MAX_RECIPIENTS,
  MIN_THROTTLE,
  MAX_THROTTLE,
  renderTemplate,
  templateVariables,
  templateFor,
  personValues,
  buildAudience,
  queueCampaign,
  recordSkipped,
  assertCompanyChannel,
  resolveCampaignChannel,
  DOKKI_BRANCH_ID,
};
