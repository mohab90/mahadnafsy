'use strict';

const { TERMINAL_SQL } = require('./leadStatuses');
const { pool } = require('./db');
const { NOT_A_LEAVER_SQL } = require('./staffLeavers');
const { logLeadEventStrict } = require('./crm');
const { findLeadById } = require('./leadRepository');
const { normalizeBranch, parseRuleList, repTakesLead } = require('./leadAssignmentPolicy');
const { intakeByStaff, hasRoom } = require('./assignmentQuota');
const { getTenantSetting } = require('./tenantSettings');

// «طريقة التوزيع» on the CRM's «التوزيع» screen: 'rr' — each new lead to the
// next rep in turn —, 'least' — to whoever holds the fewest open leads —, or
// 'none' — nobody automatically.
//
// Only the manual sheet import read it. Every lead arriving by itself
// (Facebook, the site, WhatsApp, the hourly backlog) went by open load
// whatever the screen said, so the rep holding the fewest leads took one after
// another until their cap: «ليه توزيع الداتا مش بيكون بالترتيب المفروض كل عميل
// جديد بيروح لسيلز جديد لحد ما يخلص الليمت بتاعه».
const MODES = new Set(['rr', 'least', 'none']);
async function distributionMode(tenantId, db = pool) {
  try {
    const settings = await getTenantSetting('crm_settings', { tenantId, fallback: {}, db });
    return MODES.has(settings?.autoAssign) ? settings.autoAssign : 'rr';
  } catch {
    return 'rr';
  }
}

const byName = (a, b) => String(a.name).localeCompare(String(b.name));
// Whose turn it is. In turn: whoever was handed a lead longest ago (never
// first). By load: the fewest open leads for their weight, the longest wait
// breaking a tie.
function turnOrder(mode) {
  return mode === 'least'
    ? (a, b) => (a.open / a.weight) - (b.open / b.weight) || a.lastAt - b.lastAt || byName(a, b)
    : (a, b) => a.lastAt - b.lastAt || byName(a, b);
}
const timeOf = value => (value ? new Date(value).getTime() || 0 : 0);

// The turn each rep took in a run, written back in that order: a millisecond
// apart, so the next run carries on from where this one stopped. They were all
// stamped with the same NOW(), and the next run could not tell who was first.
async function saveTurns(db, tenantId, reps) {
  const taken = reps.filter(rep => rep.given > 0 && rep.policyId).sort((a, b) => a.lastAt - b.lastAt);
  for (const [rank, rep] of taken.entries()) {
    await db.query(
      'UPDATE crm_assignment_members SET last_assigned_at=NOW(3) + INTERVAL ? MICROSECOND WHERE id=? AND tenant_id=?',
      [rank * 1000, rep.policyId, tenantId]
    );
  }
}

// Who may receive leads automatically. The CRM settings "التوزيع" screen is
// the authority: once any rep has a row there, only reps with a row that is
// switched on (and under its cap) take part. A tenant that never saved that
// screen falls back to every active sales rep.
//
// Before this, every distributor read the staff table directly, so a rep hired
// after the screen was saved was invisible on it yet took part in every
// round-robin — and under "least loaded" got nearly everything, having zero
// open leads. New reps now appear on the screen switched off and receive
// nothing until someone turns them on.
// Each rep's open leads. It is a count over every open lead of the tenant — 0.2 s at 150,000 leads, about 1 s at 600,000 — and a lead from the
// website needs it to pick its rep, while holding a pooled connection: forty forms at once (a campaign) held every connection and answered 500
// (found by CI's burst smoke at that size). The one-lead-at-a-time path may therefore read counts up to `ttlMs` old, and counts its own
// assignments on top, so a burst is still shared out by load and not poured onto whoever was least loaded when the burst began. Distribution
// screens and batch runs read fresh.
const loadsCache = new Map();
async function openLoads(tenantId, db, ttlMs = 0) {
  const now = Date.now();
  const hit = ttlMs > 0 ? loadsCache.get(tenantId) : null;
  if (hit && now - hit.at < ttlMs) return new Map(hit.loads);
  const [loads] = await db.query(
    `SELECT assigned_sales_id,COUNT(*) active_leads FROM leads
      WHERE tenant_id=? AND hidden=0
        AND status NOT IN ${TERMINAL_SQL}
        AND assigned_sales_id IS NOT NULL GROUP BY assigned_sales_id`,
    [tenantId]
  );
  const map = new Map(loads.map(row => [String(row.assigned_sales_id), Number(row.active_leads)]));
  if (ttlMs > 0) loadsCache.set(tenantId, { at: now, loads: new Map(map) });
  return map;
}
/** A lead was just given to this rep: the cached count (if there is one) includes it. */
function noteAssigned(tenantId, repId) {
  const hit = loadsCache.get(tenantId);
  if (hit) hit.loads.set(String(repId), (hit.loads.get(String(repId)) || 0) + 1);
}

async function listDistributableReps(tenantId, db = pool, options = {}) {
  const branch = options.branch ? normalizeBranch(options.branch) : null;
  const teamKey = String(options.teamKey || 'sales').trim().toLowerCase();
  const [rows] = await db.query(
    `SELECT s.id,s.name,p.id AS policy_id,p.branch_key,p.weight,p.max_open_leads,
            p.is_available,p.last_assigned_at,p.intake_limit,p.intake_period,
            p.course_ids_json,p.sources_json
       FROM staff s
       LEFT JOIN crm_assignment_members p
         ON p.tenant_id=s.tenant_id AND p.staff_id=s.id AND p.team_key=?
      WHERE s.tenant_id=? AND s.is_active=1 AND s.deleted_at IS NULL AND UPPER(s.role) IN ('SALES','SALES_COLLECTION') AND ${NOT_A_LEAVER_SQL}
      ORDER BY s.name ASC`,
    [teamKey, tenantId]
  );
  const loadByStaff = await openLoads(tenantId, db, options.loadsTtlMs);
  const configured = rows.some(row => row.policy_id != null);

  const staffById = new Map();
  for (const row of rows) {
    const entry = staffById.get(row.id) || { id: row.id, name: row.name, policies: [] };
    if (row.policy_id != null) entry.policies.push(row);
    staffById.set(row.id, entry);
  }

  // The per-period intake cap, which the batch assigner has always honoured.
  // It was applied where this roster used to be built by hand; without it here
  // capture-time assignment kept handing leads to a rep who had already taken
  // their month's limit.
  const intake = await intakeByStaff(
    tenantId,
    rows.filter(row => row.policy_id != null && row.intake_limit != null)
      .map(row => ({ staff_id: row.id, intake_period: row.intake_period })),
    db
  );

  // A tenant that never saved the screen has no turn stored anywhere: each
  // rep's turn is when they were last handed a lead. Without it every rep read
  // «never», and in turn every lead went to the first name.
  const lastLeadAt = new Map();
  if (!configured && staffById.size) {
    const [last] = await db.query(
      `SELECT assigned_sales_id, MAX(assigned_at) AS last_at FROM leads
        WHERE tenant_id=? AND assigned_sales_id IN (${[...staffById.keys()].map(() => '?').join(',')})
        GROUP BY assigned_sales_id`,
      [tenantId, ...staffById.keys()]
    );
    for (const row of last) lastLeadAt.set(String(row.assigned_sales_id), row.last_at);
  }

  const reps = [];
  for (const { id, name, policies } of staffById.values()) {
    const activeLeads = loadByStaff.get(String(id)) || 0;
    if (!configured) {
      reps.push({ id, name, policyId: null, weight: 1, maxOpenLeads: null, activeLeads, lastAssignedAt: lastLeadAt.get(String(id)) || null, intakeLimit: null, taken: 0, courseIds: null, sources: null });
      continue;
    }
    const policy = branch
      ? (policies.find(p => p.branch_key === branch) || policies.find(p => p.branch_key === '*'))
      : (policies.find(p => p.branch_key === '*') || policies[0]);
    if (!policy || !policy.is_available) continue;
    const maxOpenLeads = policy.max_open_leads == null ? null : Number(policy.max_open_leads);
    if (maxOpenLeads != null && activeLeads >= maxOpenLeads) continue;
    if (!hasRoom(policy, intake.get(String(id)) || 0)) continue;
    reps.push({
      id, name, policyId: policy.policy_id,
      weight: Math.max(Number(policy.weight) || 1, 0.1),
      maxOpenLeads, activeLeads, lastAssignedAt: policy.last_assigned_at,
      // Carried out so a batch can keep counting. Filtering here is only right
      // for one lead: a rep one short of their cap passed this check and then
      // took every lead of a batch that followed.
      intakeLimit: policy.intake_limit == null ? null : Number(policy.intake_limit),
      taken: intake.get(String(id)) || 0,
      // Which leads they take — see repTakesLead.
      courseIds: parseRuleList(policy.course_ids_json),
      sources: parseRuleList(policy.sources_json),
    });
  }
  // One lead to place: only the reps whose course and source rules take it.
  return options.lead ? reps.filter(rep => repTakesLead(rep, options.lead)) : reps;
}

// Hands out reps one lead at a time for a batch (sheet sync, bulk distribution),
// keeping each rep's caps and load current as it goes — the open-lead cap and
// the per-period intake cap both. It used to keep only the first, so a bulk
// assignment gave a rep with room for one more as many as the rotation reached
// them. Returns null once everyone is capped; callers leave the rest unassigned,
// which is where «محلي جديد» finds them.
//   mode 'rr'    — in turn: whoever was handed a lead longest ago
//   mode 'least' — lowest weighted open load first
// In turn, it carries on from the reps' last_assigned_at; it started from the
// first name every time, so each bulk distribution opened with the same rep.
//
// Pass the lead to next() and only reps whose course and source rules take it
// are considered; null then also means nobody takes this one.
function createRepRotation(reps, { mode = 'rr' } = {}) {
  const order = turnOrder(mode);
  for (const rep of reps) {
    rep.lastAt = rep.lastAt ?? timeOf(rep.lastAssignedAt);
    rep.weight = Math.max(Number(rep.weight) || 1, 0.1);
    rep.given = rep.given || 0;
  }
  let clock = Math.max(Date.now(), ...reps.map(rep => rep.lastAt));
  return {
    next(lead = null) {
      const open = reps.filter(rep => (rep.maxOpenLeads == null || rep.activeLeads < rep.maxOpenLeads)
        && hasRoom({ intake_limit: rep.intakeLimit }, rep.taken)
        && repTakesLead(rep, lead));
      if (!open.length) return null;
      for (const entry of open) entry.open = entry.activeLeads;
      const rep = [...open].sort(order)[0];
      rep.activeLeads += 1;
      rep.taken = (rep.taken || 0) + 1;
      rep.given += 1;
      rep.lastAt = ++clock;
      return rep;
    },
    /** Persist the turns, so the next distribution carries on from here. */
    flush(db, tenantId) { return saveTurns(db, tenantId, reps); },
  };
}

// Canonical single-lead picker used at capture time (public registration,
// chatbot, self-registration, Facebook Lead Ads, WhatsApp/Messenger inbound).
// Load counts only leads still open, so a veteran's converted history does not
// make them look permanently "full". options.lead ({ source, courseIds }, or a
// leads row) limits the pick to reps whose course and source rules take it.
//
// Picks are taken one at a time per institute (6 Dec 2026 review, B5): five leads of one campaign in the same second each read the same turn order —
// the turn written by the first sits in its caller's transaction, unseen by the others until it commits — and all five went to the same rep. Each pick
// now waits for the one before it, and sees the turn it took (recentTurns) whether or not that transaction has committed yet. The counts of open leads
// come from a short cache (SINGLE_LEAD_LOADS_TTL_MS) with this process's own assignments added (P2: the count is about a second at production size,
// and it was read afresh for every lead and message).
const pickQueues = new Map();
const recentTurns = new Map();
// A wait is never longer than PICK_WAIT_MS: a pick runs on its caller's connection, and one that is held up by a lock of a transaction queued behind it
// must not hold that transaction forever — past the wait, the next pick goes ahead as it did before the queue existed.
const PICK_WAIT_MS = 3000;
function oneAtATime(tenantId, work) {
  const queued = pickQueues.get(tenantId) || Promise.resolve();
  let timer;
  const before = Promise.race([queued, new Promise(resolve => { timer = setTimeout(resolve, PICK_WAIT_MS); timer.unref?.(); })])
    .finally(() => clearTimeout(timer));
  const run = before.then(work, work);
  const settled = run.then(() => {}, () => {});
  pickQueues.set(tenantId, settled);
  settled.then(() => { if (pickQueues.get(tenantId) === settled) pickQueues.delete(tenantId); });
  return run;
}
function turnTakenAt(tenantId, repId, fromDb) {
  const mine = recentTurns.get(tenantId)?.get(String(repId)) || 0;
  return Math.max(fromDb, mine);
}
function noteTurn(tenantId, repId) {
  if (!recentTurns.has(tenantId)) recentTurns.set(tenantId, new Map());
  const turns = recentTurns.get(tenantId);
  // Strictly increasing, so two picks in one millisecond still order.
  const last = Math.max(0, ...turns.values());
  turns.set(String(repId), Math.max(Date.now(), last + 1));
}

async function getNextSalesRep(tenantId, db = pool, options = {}) {
  return oneAtATime(tenantId, async () => {
    const mode = options.mode || await distributionMode(tenantId, db);
    if (mode === 'none') return null;
    const loadsTtlMs = options.loadsTtlMs ?? SINGLE_LEAD_LOADS_TTL_MS;
    const reps = await listDistributableReps(tenantId, db, {
      branch: options.branch,
      teamKey: options.teamKey,
      lead: options.lead,
      loadsTtlMs,
    });
    const rep = reps
      .map(entry => ({ ...entry, open: entry.activeLeads, lastAt: turnTakenAt(tenantId, entry.id, timeOf(entry.lastAssignedAt)) }))
      .sort(turnOrder(mode))[0] || null;
    if (rep?.policyId) {
      await db.query(
        'UPDATE crm_assignment_members SET last_assigned_at=NOW(3) WHERE id=? AND tenant_id=?',
        [rep.policyId, tenantId]
      );
    }
    if (rep) noteTurn(tenantId, rep.id);
    if (rep && loadsTtlMs > 0) noteAssigned(tenantId, rep.id);
    return rep ? { id: rep.id, name: rep.name } : null;
  });
}

async function assignLead({ tenantId, leadId, salesId, actor = null, reason = 'Lead assigned', metadata = {} }, db = null) {
  if (!tenantId || !leadId || !salesId) {
    const error = new Error('tenantId, leadId and salesId are required');
    error.statusCode = 400;
    throw error;
  }
  const ownsConnection = !db;
  const conn = db || await pool.getConnection();
  try {
    if (ownsConnection) await conn.beginTransaction();
    const lead = await findLeadById({ tenantId, leadId, db: conn, forUpdate: true });
    if (!lead) {
      const error = new Error('Lead not found');
      error.statusCode = 404;
      throw error;
    }
    const [[staff]] = await conn.query(
      "SELECT id,name FROM staff WHERE id=? AND tenant_id=? AND UPPER(role) IN ('SALES','SALES_COLLECTION') AND is_active=1 AND deleted_at IS NULL LIMIT 1",
      [salesId, tenantId]
    );
    if (!staff) {
      const error = new Error('Active sales staff not found');
      error.statusCode = 409;
      throw error;
    }
    if (String(lead.assigned_sales_id || '') === String(staff.id)) {
      if (ownsConnection) await conn.commit();
      return { changed: false, leadId, salesId: staff.id, salesName: staff.name };
    }
    await conn.query(
      // assigned_at is what the intake cap counts over. The column has existed
      // for a while and nothing wrote to it — all 2,380 assigned leads had it
      // NULL — so no cap could have worked before this.
      'UPDATE leads SET assigned_sales_id=?,assigned_sales_name=?,assigned_at=NOW(),followup_pool_at=NULL,updated_at=NOW() WHERE id=? AND tenant_id=?',
      [staff.id, staff.name, leadId, tenantId]
    );
    await logLeadEventStrict(leadId, 'assigned', reason, {
      fromSalesId: lead.assigned_sales_id || null,
      fromSalesName: lead.assigned_sales_name || null,
      salesId: staff.id,
      salesName: staff.name,
      actor,
      ...metadata,
    }, tenantId, conn);
    if (ownsConnection) await conn.commit();
    return { changed: true, leadId, salesId: staff.id, salesName: staff.name };
  } catch (error) {
    if (ownsConnection) await conn.rollback().catch(() => {});
    throw error;
  } finally {
    if (ownsConnection) conn.release();
  }
}


/**
 * A picker for a whole import run.
 *
 * getNextSalesRep answers one lead at a time and takes two queries plus a write
 * to do it. The sheet sync assigns inside a loop that has run 2,078 leads in a
 * single pass, and its own copy of the fairness rules did a GROUP BY per lead
 * for the "least loaded" mode — an N+1 the size of the import.
 *
 * This loads the roster, the open-lead counts and the period intake once, then
 * picks in memory and keeps its own running totals, so a batch costs one read
 * rather than one per row. The rules are the same ones getNextSalesRep applies:
 * unavailable reps are skipped, the open cap and the intake cap both stop a rep
 * receiving, and among those left the least loaded goes first with the longest
 * wait breaking ties.
 *
 * Returns null once every rep is capped, and the caller leaves the lead
 * unassigned rather than pushing someone past a limit the owner set.
 */
async function createBatchAssigner(tenantId, db = pool, options = {}) {
  const branch = normalizeBranch(options.branch);
  const order = turnOrder(options.mode || await distributionMode(tenantId, db));
  const teamKey = String(options.teamKey || 'sales').trim().toLowerCase();

  const [rows] = await db.query(
    `SELECT s.id,s.name,p.id AS policy_id,p.branch_key,p.weight,p.max_open_leads,
            p.is_available,p.last_assigned_at,p.intake_limit,p.intake_period,
            p.course_ids_json,p.sources_json
       FROM staff s
       LEFT JOIN crm_assignment_members p
         ON p.tenant_id=s.tenant_id AND p.staff_id=s.id AND p.team_key=?
        AND p.branch_key IN (?, '*')
      WHERE s.tenant_id=? AND s.is_active=1 AND s.deleted_at IS NULL AND UPPER(s.role) IN ('SALES','SALES_COLLECTION') AND ${NOT_A_LEAVER_SQL}`,
    [teamKey, branch, tenantId]
  );

  const [loads] = await db.query(
    `SELECT assigned_sales_id,COUNT(*) active_leads FROM leads
      WHERE tenant_id=? AND hidden=0
        AND status NOT IN ${TERMINAL_SQL}
        AND assigned_sales_id IS NOT NULL GROUP BY assigned_sales_id`,
    [tenantId]
  );
  const loadByStaff = new Map(loads.map(row => [String(row.assigned_sales_id), Number(row.active_leads)]));

  // The "التوزيع" screen is the authority here too, exactly as it is in
  // listDistributableReps. Treating a rep with no row on it as available is
  // what sent a sheet import to every newly hired rep at once — they were
  // invisible on the screen, held no open leads, and so came first under
  // "least loaded".
  const configured = rows.some(row => row.policy_id != null);

  // one policy row per rep, preferring the branch-specific one over the wildcard
  const selected = new Map();
  for (const row of rows) {
    const current = selected.get(row.id);
    if (!current || (row.branch_key === branch && current.branch_key !== branch)) selected.set(row.id, row);
  }

  const candidates = [...selected.values()];
  const intake = await intakeByStaff(
    tenantId,
    candidates.filter(row => row.intake_limit != null).map(row => ({
      staff_id: row.id, intake_period: row.intake_period,
    })),
    db
  );

  const state = candidates.map(row => ({
    id: row.id,
    name: row.name,
    policyId: row.policy_id,
    available: configured ? (row.policy_id != null && Boolean(row.is_available)) : true,
    weight: Math.max(Number(row.weight) || 1, 0.1),
    maxOpen: row.policy_id == null ? null : row.max_open_leads,
    intakeLimit: row.policy_id == null ? null : row.intake_limit,
    intakePeriod: row.intake_period,
    open: loadByStaff.get(String(row.id)) || 0,
    taken: intake.get(String(row.id)) || 0,
    lastAt: row.last_assigned_at ? new Date(row.last_assigned_at).getTime() : 0,
    given: 0,
    courseIds: row.policy_id == null ? null : parseRuleList(row.course_ids_json),
    sources: row.policy_id == null ? null : parseRuleList(row.sources_json),
  }));

  // Later than any turn already on record, so a rep served in this run is
  // never mistaken for one still waiting.
  let clock = Math.max(Date.now(), ...state.map(rep => rep.lastAt));

  return {
    /**
     * The rep who should take the next lead, or null when everyone is capped —
     * or, given the lead, when no rep's course and source rules take it.
     */
    next(lead = null) {
      const open = state
        .filter(rep => rep.available)
        .filter(rep => repTakesLead(rep, lead))
        .filter(rep => rep.maxOpen == null || rep.open < Number(rep.maxOpen))
        .filter(rep => hasRoom({ intake_limit: rep.intakeLimit }, rep.taken))
        .sort(order);
      const rep = open[0];
      if (!rep) return null;
      rep.open += 1;
      rep.taken += 1;
      rep.given += 1;
      rep.lastAt = ++clock;
      return { id: rep.id, name: rep.name };
    },

    /** Everyone who took at least one, for the run's log line. */
    summary() {
      return state.filter(rep => rep.given > 0).map(rep => ({ name: rep.name, given: rep.given }));
    },

    /** True when nobody can take another — the caller can stop trying. */
    exhausted() {
      return !state.some(rep =>
        rep.available
        && (rep.maxOpen == null || rep.open < Number(rep.maxOpen))
        && hasRoom({ intake_limit: rep.intakeLimit }, rep.taken));
    },

    /** Persist the turns so the next run carries on from the rep after the last. */
    flush() { return saveTurns(db, tenantId, state); },
  };
}

// What the website's one-lead path asks for (lib/publicLead.js, routes/lead-capture-crm.js): counts up to this old.
const SINGLE_LEAD_LOADS_TTL_MS = 20000;

module.exports = { SINGLE_LEAD_LOADS_TTL_MS, assignLead, createBatchAssigner, createRepRotation, distributionMode, getNextSalesRep, listDistributableReps };
