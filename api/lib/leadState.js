'use strict';

const { pool } = require('./db');
const { uuidv4 } = require('./id');
const { findLeadById } = require('./leadRepository');
const { LEAD_STATUSES, CONVERTED_LEAD_STATUSES, normalizeLeadStatus } = require('./leadStatuses');
const { validateTransition } = require('./leadPipeline');

const HIDING_STATUS = 'not_interested_hidden';

async function transitionLead({
  tenantId,
  leadId,
  toStatus,
  actor = null,
  reason = null,
  metadata = {},
  db = null,
  // Skip the configurable-pipeline check. Reserved for transitions driven by a
  // fact that already happened and cannot be undone by a workflow rule — a
  // confirmed provider payment being the case this exists for. Without it, a
  // tenant whose custom pipeline omits the lead's current status would get a 409
  // from validateTransition and the paying customer would stay an open lead.
  // Everything else (locking, the UPDATE, the timeline row) still goes through
  // this one service, so history stays consistent.
  force = false,
  // A payment converts the lead it came from whatever the sales list made of it:
  // 463 clients' leads were hidden (8 Oct 2026), and approving or recording a
  // paid payment for any of them answered «Lead not found» and saved nothing.
  // includeHidden finds a hidden lead; missingOk lets the money through when the
  // lead is gone altogether.
  includeHidden = false,
  missingOk = false,
}) {
  if (!tenantId || !leadId) {
    const error = new Error('tenantId and leadId are required');
    error.statusCode = 400;
    throw error;
  }
  const status = normalizeLeadStatus(toStatus);
  const ownsConnection = !db;
  const conn = db || await pool.getConnection();
  try {
    if (ownsConnection) await conn.beginTransaction();
    const lead = await findLeadById({ tenantId, leadId, db: conn, forUpdate: true, includeHidden });
    if (!lead && missingOk) {
      if (ownsConnection) await conn.commit();
      return { changed: false, missing: true };
    }
    if (!lead) {
      const error = new Error('Lead not found');
      error.statusCode = 404;
      throw error;
    }
    const fromStatus = String(lead.status || '').toLowerCase();
    if (fromStatus === status) {
      // «مش مهتم ومخفي» means hidden, whoever asks: a lead already at that status but showing (a form brought it back, someone unhid
      // it) is hidden again by the same request.
      if (status === HIDING_STATUS) await conn.query('UPDATE leads SET hidden=1 WHERE id=? AND tenant_id=? AND hidden=0', [leadId, tenantId]);
      if (ownsConnection) await conn.commit();
      return { changed: false, fromStatus, toStatus: status };
    }
    if (!force) await validateTransition(tenantId, fromStatus, status, conn);

    // 'converted' has to mean a customer exists.
    //
    // Production carries 34 real leads sitting at converted with no subscriber
    // behind them — Google Sheet imports with no email, mostly, all stamped
    // within a second of each other on 2026-08-06. Converted leads are excluded
    // from the pipeline, so each of those people left the sales list without
    // arriving anywhere: nobody is chasing them and no customer record answers
    // for them. They are invisible in exactly the way that stops anyone
    // noticing.
    //
    // The routes cannot write leads.status directly — crmLeadIntegrity pins
    // that — so this service is the one door, and it was not checking. Every one
    // of the nine callers that converts a lead already has a subscriber and
    // already names it in metadata.subscriberId, so the check costs them
    // nothing; what it stops is the tenth caller, and the bulk status edit,
    // from reopening the same hole.
    //
    // Accepts either the link (subscribers.lead_id) or the caller's own claim,
    // because they are not always the same: the payment-proof path converts on
    // proof.lead_id while the subscriber it activates may have been linked by
    // identity rather than by that column.
    // 'won' is a sale as well (CONVERTED_LEAD_STATUSES — every report counts it with 'converted'), so it needs the
    // same customer behind it: PUT /crm/leads/:id/status took it from anyone with no check at all.
    if (CONVERTED_LEAD_STATUSES.has(status)) {
      const claimed = metadata?.subscriberId ? String(metadata.subscriberId) : null;
      const [[customer]] = await conn.query(
        `SELECT id FROM subscribers
          WHERE tenant_id=? AND (lead_id=?${claimed ? ' OR id=?' : ''}) LIMIT 1`,
        claimed ? [tenantId, leadId, claimed] : [tenantId, leadId]
      );
      if (!customer) {
        const error = new Error('لا يمكن تعليم الليد كمحوَّل قبل إنشاء العميل — استخدم مسار التحويل');
        error.statusCode = 409;
        throw error;
      }
    }

    await conn.query(
      // The status that says «hidden» hides the lead here, in the one function every writer goes through — the rule used to live in a
      // single route, so the same status set from the bulk edit, the lead's own save or a sheet import left the lead on the list.
      'UPDATE leads SET status=?, hidden=IF(?, 1, hidden), updated_at=NOW() WHERE id=? AND tenant_id=?',
      [status, status === HIDING_STATUS ? 1 : 0, leadId, tenantId]
    );
    await conn.query(
      `INSERT INTO lead_timeline (id,tenant_id,lead_id,event_type,description,meta_json,at)
       VALUES (?,?,?,'status_changed',?,?,NOW())`,
      [uuidv4(), tenantId, leadId, reason || `Status changed: ${fromStatus || 'unknown'} -> ${status}`,
        JSON.stringify({ from: fromStatus || null, to: status, actor, ...metadata })]
    );
    if (ownsConnection) await conn.commit();
    return { changed: true, fromStatus, toStatus: status };
  } catch (error) {
    if (ownsConnection) await conn.rollback().catch(() => {});
    throw error;
  } finally {
    if (ownsConnection) conn.release();
  }
}

// Archiving a client and restoring one move their lead with them.
//
// 'converted' means a customer exists, and an archived client is not one: the
// reconcile check flagged three leads left at converted after their clients
// were archived — two bookings made by mistake and a test — and a lead left
// there is out of every sales list. Archiving puts the lead back where it
// stood before converting (lead_timeline has it); restoring converts it again.
// Both follow a fact that already happened, so the pipeline rules do not
// apply (force).
async function reopenLeadOfArchivedClient({ tenantId, subscriberId, actor = null, db }) {
  const [[lead]] = await db.query(
    `SELECT l.id FROM subscribers s JOIN leads l ON l.id=s.lead_id AND l.tenant_id=s.tenant_id
      WHERE s.id=? AND s.tenant_id=? AND l.status='converted'
        AND NOT EXISTS (SELECT 1 FROM subscribers o WHERE o.tenant_id=s.tenant_id AND o.lead_id=l.id
                          AND o.id<>s.id AND o.deleted_at IS NULL)`,
    [subscriberId, tenantId]);
  if (!lead) return null;
  const [[before]] = await db.query(
    `SELECT JSON_UNQUOTE(JSON_EXTRACT(meta_json,'$.from')) AS status FROM lead_timeline
      WHERE tenant_id=? AND lead_id=? AND event_type='status_changed'
        AND JSON_UNQUOTE(JSON_EXTRACT(meta_json,'$.to'))='converted'
      ORDER BY at DESC LIMIT 1`,
    [tenantId, lead.id]);
  const status = LEAD_STATUSES.has(before?.status) && before.status !== 'converted' ? before.status : 'new';
  return transitionLead({
    tenantId, leadId: lead.id, toStatus: status, actor, db, force: true,
    reason: 'Client archived — lead back in the pipeline', metadata: { subscriberId },
  });
}

async function reconvertLeadOfRestoredClient({ tenantId, subscriberId, actor = null, db }) {
  const [[lead]] = await db.query(
    `SELECT l.id FROM subscribers s JOIN leads l ON l.id=s.lead_id AND l.tenant_id=s.tenant_id
      WHERE s.id=? AND s.tenant_id=? AND l.status<>'converted'`,
    [subscriberId, tenantId]);
  if (!lead) return null;
  return transitionLead({
    tenantId, leadId: lead.id, toStatus: 'converted', actor, db, force: true,
    reason: 'Client restored from the archive', metadata: { subscriberId },
  });
}

/** The lead a payment came from becomes «converted» — hidden or gone, the money is never refused for it. */
const convertLeadOfPayment = args => transitionLead({ ...args, toStatus: 'converted', includeHidden: true, missingOk: true });

/**
 * A payment sent to the manager for review (a collection account's new client: routes/subscriber-payments.js) is not a sale yet — the lead cannot be «converted» before the
 * client exists — but it is not «جديد» any more either: it showed under «المتابعات» as if nobody had touched it. A lead still at «جديد» or «تم التواصل» reads
 * «مهتم — حجز» until the review ends one way or the other; a lead already further along is left where it is.
 */
async function markLeadPaymentSent({ tenantId, leadId, actor = null, requestId = null, db }) {
  const [[lead]] = await db.query('SELECT status FROM leads WHERE id=? AND tenant_id=? LIMIT 1', [leadId, tenantId]);
  if (!lead || !['new', 'contacted'].includes(String(lead.status || '').toLowerCase())) return null;
  return transitionLead({
    tenantId, leadId, toStatus: 'interested_booking', actor, db, force: true,
    reason: 'Payment sent to the manager for review', metadata: { requestId },
  });
}

module.exports = { LEAD_STATUSES, convertLeadOfPayment, markLeadPaymentSent, normalizeLeadStatus, reconvertLeadOfRestoredClient, reopenLeadOfArchivedClient, transitionLead };
