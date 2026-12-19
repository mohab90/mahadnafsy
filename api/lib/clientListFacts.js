'use strict';

// «عملاء الأونلاين» and «عملاء الدقي» without reading every client in full (19 Nov 2026).
//
// Both screens page from the server (lib/staffClientsView.js), but every open read the whole scope — 22,000 clients with their
// payments, enrolments, plans, placements and certificates — and shaped them in node: 5-6 s cold, and cold again 15 s later.
// What the view reads of a client is small (clientFacts: status, market, the follow-up dates, what they owe, what they hold,
// what they paid when), so it is kept, one row per client, in client_list_facts — worked out by the view's own rules, so there
// is one rulebook — and in this process's memory.
//
// Fresh without trusting every write path to say so: each client has a signature, a hash of every row the facts are worked
// out from (the client's row, payments, enrolments, instalment plans, agreed prices, placements, certificates) and of the
// price list. A refresh compares the signatures (one query, ~1.5 s at 30,000 clients) and works out again only the clients whose
// signature moved — a payment recorded by any route, a script or an import is picked up alike. After a write in this process the
// next list waits for a refresh (so what was just saved is in it); otherwise one starts behind the list when the last began more than MAX_AGE_MS ago (writes by
// a job, a script or another process), and the list is drawn from what is held meanwhile (a client made since is worked out on the spot, and the rows on the
// page are always read fresh). tools/rebuild-client-list-facts.cjs works every client out again.

const { createHash } = require('crypto');
const logger = require('./logger');
const { clientFacts } = require('./staffClientsView');

// After a write in this process the next list waits for a refresh; without one, a refresh starts behind a list every MAX_AGE_MS (writes by a job, a script or another process).
const MAX_AGE_MS = 60 * 1000;
// Somebody else's write is brought in behind the list, no more often than this (29 Nov 2026, «صفحه عملاء الاونلاين تقيله جدا جدا»: with the whole staff
// saving — a lead's follow-up, an inbox reply, an HR entry — every list waited for a comparison of every client, and the comparisons ran back to back).
const OTHERS_GAP_MS = 10 * 1000;
// The longest a list after a write waits for the refresh that holds it.
const WRITE_WAIT_MS = 3000;
/** Wait for the promise, but no longer than ms (it goes on behind). */
const within = (promise, ms) => new Promise(resolve => {
  if (ms <= 0) { resolve(); return; }
  const timer = setTimeout(resolve, ms);
  timer.unref?.();
  promise.then(() => { clearTimeout(timer); resolve(); }, () => { clearTimeout(timer); resolve(); });
});
const REFRESH_DELAY_MS = 1000;
const CHUNK = 500;
// Raised whenever clientFacts (lib/staffClientsView.js) keeps something new or reads a rule differently: every client is worked out again.
const FACTS_VERSION = 6; // 6: the market reads the phone when nothing else names it (lib/clientMarket.js, 17 Dec 2026)

// CONCAT_WS skips a NULL, so a value moved between two adjacent nullable columns (course_id to bundle_id, assigned_cs_id to assigned_sales_id) hashed the same:
// the hash also takes a mask of which columns are NULL (cheap integer arithmetic; casting every column to text cost half as much again).
const crc = columns => {
  const list = columns.split(',').map(column => column.trim());
  return `CRC32(CONCAT_WS('|', ${list.join(', ')}, ${list.map((column, index) => `(${column} IS NULL) * ${2 ** index}`).join(' + ')}))`;
};
// Every input of a client's facts, as one hash per client. BIT_XOR keeps a child table's hash independent of row order.
const CHILDREN = [
  ['payments', 'id, amount, amount_egp, currency, payment_type, payment_method, transaction_id, is_installment, course_id, bundle_id, course_expected, `date`, status, source, item_title, branch', 'deleted_at IS NULL'],
  ['enrollments', 'course_id, bundle_id, access_type, lecture_limit, status, enrolled_at', '1=1'],
  ['installment_plans', 'id, course_id, bundle_id, total_amount, currency, installments_count, installment_amounts, due_dates, paid_dates, paid_amounts, created_at', '1=1'],
  ['client_item_money', 'item_key, agreed_price, prior_paid', '1=1'],
  ['subscriber_course_branches', 'item_key, branch', '1=1'],
  ['course_completions', 'id, course_id, status', 'deleted_at IS NULL'],
  // The contacts a person made, on the client or on the lead they were (lib/clientContacts.js): the next contact a list filters by is the newest one's.
  [`(SELECT tenant_id, subscriber_id, id, date, next_follow_up FROM communications WHERE direction='OUT' AND staff_id IS NOT NULL AND subscriber_id IS NOT NULL
     UNION ALL SELECT cm.tenant_id, sl.id, cm.id, cm.date, cm.next_follow_up FROM communications cm JOIN subscribers sl ON sl.lead_id = cm.lead_id AND sl.tenant_id = cm.tenant_id
      WHERE cm.direction='OUT' AND cm.staff_id IS NOT NULL) contacts`, 'id, `date`, next_follow_up', '1=1'],
];
// with what decides whose list a client is in (the rep, their lead): a change moves the version the lists hold the scope by
const CLIENT_COLUMNS = 's.crm_json, s.client_status, s.market, s.branch, s.is_active, s.name, s.phone, s.email, s.client_code, s.created_at, s.assigned_cs_id, s.assigned_sales_id, s.lead_id';

/** One query: every client of the tenant (not deleted) with the signature of their facts. */
function signatureSql() {
  const joins = CHILDREN.map(([table, columns, where], index) => `LEFT JOIN (
      SELECT subscriber_id, COUNT(*) AS n, BIT_XOR(${crc(columns)}) AS h FROM ${table}
       WHERE tenant_id = ? AND ${where} GROUP BY subscriber_id) c${index} ON c${index}.subscriber_id = s.id`).join('\n');
  const parts = CHILDREN.map((_, index) => `COALESCE(c${index}.n, 0), COALESCE(c${index}.h, 0)`).join(', ');
  return {
    sql: `SELECT s.id, MD5(CONCAT_WS('|', ${crc(CLIENT_COLUMNS)}, ${parts}, ?)) AS signature
            FROM subscribers s
            ${joins}
           WHERE s.tenant_id = ? AND s.deleted_at IS NULL`,
    // in the order of the placeholders: the price list's signature (in the SELECT), each child table's tenant, the clients' tenant
    params: (tenantId, catalogueSignature) => [catalogueSignature, ...CHILDREN.map(() => tenantId), tenantId],
  };
}

/** The price list's part of every signature: a price that moves changes what every client of it owes. */
function catalogueSignature(catalogue) {
  const plain = map => [...map.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
  return createHash('md5').update(JSON.stringify([plain(catalogue.courses), plain(catalogue.bundles), catalogue.rates || null])).digest('hex');
}

// Per tenant, in this process: { byId: Map(id -> { signature, sortAt, createdAt, facts }), version, loaded, refreshing, startedAt }
const tenants = new Map();
// Any write that can change a client's row; one that named nobody (a job, a webhook, a test), which every next list waits for; and each writer's own last write,
// which only that person's next list waits for — what they just saved is in it, and nobody waits for somebody else's save.
let lastWriteAt = 0;
let sharedWriteAt = 0;
const writerAt = new Map();
const ownWriteOf = viewer => Math.max(sharedWriteAt, viewer ? writerAt.get(String(viewer)) || 0 : 0);
const stateOf = tenantId => {
  if (!tenants.has(tenantId)) tenants.set(tenantId, { byId: new Map(), version: 0, loaded: null, refreshing: null, startedAt: 0 });
  return tenants.get(tenantId);
};

/** A write succeeded in this process (lib/httpApp.js): the writer's next list waits for a refresh, everybody else's starts one behind it. */
function noteWrite(writer = null) {
  const now = Date.now();
  lastWriteAt = now;
  if (writer) writerAt.set(String(writer), now); else sharedWriteAt = now;
}

// The client-side routes that record or settle a payment (checkout, Paymob's callback and webhook, a payment proof, an order, an instalment's checkout).
const CLIENT_PAYMENT_ENTRY = /^\/api\/(orders\/reserve|payments\/paymob-init|paymob\/verify|webhooks\/paymob|me\/payment-proof|me\/installments\/[^/]+\/entries\/[^/]+\/checkout)\/?$/;

/**
 * True when this successful write can change what a client's list row shows: anything a signed-in staff or admin account does, and the client-side payment
 * entry points. A student's login, a community post or a chat cannot; the background refresh (MAX_AGE_MS) picks up anything else.
 */
function changesClientFacts(req) {
  const url = String(req.originalUrl || req.url || '').split('?')[0];
  return Boolean(req.staffRecord || req.isSuperAdmin || /^\/api\/(admin|staff)\//.test(url) || CLIENT_PAYMENT_ENTRY.test(url));
}

const time = value => (value ? new Date(value).getTime() : 0);
const dateOf = value => { const at = value ? new Date(value) : null; return at && !Number.isNaN(at.getTime()) ? at : null; };
// the lists' order as numbers, worked out once per client rather than at every comparison
const entry = (signature, sortAt, createdAt, facts) => ({ signature, sortAt, createdAt, sortKey: time(sortAt), createdKey: time(createdAt), facts });
const entryOf = row => entry(row.signature, row.sort_at, row.created_at, JSON.parse(row.facts));

async function loadStored(db, tenantId, st) {
  const [rows] = await db.query('SELECT subscriber_id, signature, sort_at, created_at, facts FROM client_list_facts WHERE tenant_id = ?', [tenantId]);
  for (const row of rows) st.byId.set(row.subscriber_id, entryOf(row));
  st.version += 1;
  return rows.length;
}

/**
 * Compares every client's signature with the one held and works out again those that moved (or are new); forgets the
 * clients that are gone. `shapeLite(ids)`: the clients as the lists shape them (routes/admin/stafflists.js), lite.
 * Returns { checked, changed, removed }.
 */
async function refreshFacts(db, { tenantId, shapeLite, catalogue, force = false, dryRun = false }) {
  const st = stateOf(tenantId);
  if (!st.loaded) st.loaded = loadStored(db, tenantId, st);
  await st.loaded;
  const catalogueSig = `${FACTS_VERSION}:${catalogueSignature(catalogue)}`;
  const query = signatureSql();
  const [current] = await db.query(query.sql, query.params(tenantId, catalogueSig));
  const changed = current.filter(row => force || st.byId.get(row.id)?.signature !== row.signature);
  const present = new Set(current.map(row => row.id));
  const removed = [...st.byId.keys()].filter(id => !present.has(id));
  if (dryRun) return { checked: current.length, changed: changed.length, removed: removed.length, dryRun: true };
  const signatureOf = new Map(changed.map(row => [row.id, row.signature]));
  for (let i = 0; i < changed.length; i += CHUNK) {
    const ids = changed.slice(i, i + CHUNK).map(row => row.id);
    const clients = await shapeLite(ids);
    const values = clients.map(client => {
      const held = entry(signatureOf.get(client.id), client.latestSubscriptionAt || client.createdAt, client.createdAt, clientFacts(client, catalogue));
      st.byId.set(client.id, held);
      // A date that came as text («…T21:00:00.000Z», an enrolment's) is refused by the column, and one refused row lost the whole chunk: 74 refreshes failed in three days.
      return [tenantId, client.id, held.signature, dateOf(held.sortAt), dateOf(held.createdAt), JSON.stringify(held.facts)];
    });
    if (values.length) {
      await db.query(
        `INSERT INTO client_list_facts (tenant_id, subscriber_id, signature, sort_at, created_at, facts) VALUES ?
         ON DUPLICATE KEY UPDATE signature=VALUES(signature), sort_at=VALUES(sort_at), created_at=VALUES(created_at), facts=VALUES(facts)`, [values]);
    }
  }
  for (let i = 0; i < removed.length; i += CHUNK) {
    const ids = removed.slice(i, i + CHUNK);
    ids.forEach(id => st.byId.delete(id));
    await db.query(`DELETE FROM client_list_facts WHERE tenant_id = ? AND subscriber_id IN (${ids.map(() => '?').join(',')})`, [tenantId, ...ids]);
  }
  if (changed.length || removed.length) st.version += 1;
  return { checked: current.length, changed: changed.length, removed: removed.length };
}

/** One refresh at a time per tenant in this process. */
function startRefresh(db, options) {
  const st = stateOf(options.tenantId);
  if (!st.refreshing) {
    const began = Date.now();
    st.startedAt = began;
    st.rebuilding = Boolean(options.rebuild);
    st.refreshing = refreshFacts(db, options)
      // what is held now holds every write made before this refresh began (see factsFor)
      .then(() => { st.coveredUpTo = Math.max(st.coveredUpTo || 0, began); })
      .catch(error => { logger.error('[client-list-facts] refresh failed', { tenantId: options.tenantId, error: error.message }); })
      .finally(() => { st.refreshing = null; st.rebuilding = false; });
  }
  return st.refreshing;
}

/**
 * The facts of the clients with these ids, in the lists' order (newest subscription, then newest client, then id — the
 * order the scope query used), and the version of what is held (for the caller's cache key).
 */
async function factsFor(db, { tenantId, ids, shapeLite, catalogue, viewer = null }) {
  const st = stateOf(tenantId);
  if (!st.loaded) st.loaded = loadStored(db, tenantId, st);
  const stored = await st.loaded;
  if (!stored && !st.byId.size) {
    // Nothing kept yet (the first list after the table was made): worked out now, once.
    await startRefresh(db, { tenantId, shapeLite, catalogue });
  } else if (st.rebuilding) {
    // The full rebuild the server started at boot (warm) is running, ~90 s at 30,000 clients: no list waits for it, with or without a write since. It is drawn from
    // what is held (the facts of the version before, as good as ever: only their signatures differ) and the rebuild brings the rest in.
  } else if (ownWriteOf(viewer) > (st.coveredUpTo || 0)) {
    // A write since the last refresh began (a payment, an enrolment, a follow-up…): the list waits for the refresh and is drawn from it. It was drawn from
    // what was held and refreshed behind it, at most every ten seconds, so a payment showed only a list or two later (19 Nov 2026, «دفعات مش بتظهر عند خدمة
    // العملاء او بتتأخر»). A refresh already running began before that write and cannot hold it: it is waited for, then one more is made.
    // Only so long, though (WRITE_WAIT_MS): the comparison is ~1.5 s at 30,000 clients on a quiet server and 3-9 s on a loaded one; past the limit the list is
    // drawn from what is held, the refresh lands behind it, and the next list after it is drawn from that.
    if (st.scheduled) { clearTimeout(st.scheduled); st.scheduled = null; }
    const deadline = Date.now() + Number(process.env.CLIENT_FACTS_WRITE_WAIT_MS ?? WRITE_WAIT_MS);
    if (st.refreshing) await within(st.refreshing, deadline - Date.now());
    if (st.startedAt < ownWriteOf(viewer) && !st.refreshing) await within(startRefresh(db, { tenantId, shapeLite, catalogue }), deadline - Date.now());
  } else if (!st.scheduled && !st.refreshing && Date.now() - st.startedAt > (st.startedAt < lastWriteAt ? OTHERS_GAP_MS : MAX_AGE_MS)) {
    // somebody else's write (or none for a while): brought in behind this list, which is drawn from what is held
    // a moment later, not beside this list's own queries (the comparison is ~1.5 s of database work at 30,000 clients)
    st.scheduled = setTimeout(() => { st.scheduled = null; startRefresh(db, { tenantId, shapeLite, catalogue }); }, REFRESH_DELAY_MS);
    st.scheduled.unref?.();
  }
  // A client in the scope that is not held yet (made since the last refresh): worked out now, with the page.
  const missing = ids.filter(id => !st.byId.has(id));
  if (missing.length) {
    const clients = await shapeLite(missing);
    for (const client of clients) {
      st.byId.set(client.id, entry('', client.latestSubscriptionAt || client.createdAt, client.createdAt, clientFacts(client, catalogue)));
    }
    st.version += 1;
  }
  const entries = ids.map(id => st.byId.get(id)).filter(Boolean);
  entries.sort((a, b) => (b.sortKey - a.sortKey) || (b.createdKey - a.createdKey)
    || (a.facts.id < b.facts.id ? 1 : a.facts.id > b.facts.id ? -1 : 0));
  return { facts: entries.map(entry => entry.facts), version: st.version };
}

/** What is kept is read into this process before the first list asks (a production web process, at start). */
function warm(db, tenantId, source = null) {
  const st = stateOf(tenantId);
  if (!st.loaded) st.loaded = loadStored(db, tenantId, st);
  return st.loaded.then(async count => {
    // With a source ({ catalogue(), shapeLite(ids) }: the lists' own, routes/admin/stafflists.js): after a release that changed how the signatures are made every client is
    // worked out again here, behind the scenes, so the first list after a deploy does not wait for it (it would run past the request limit).
    if (source && count) startRefresh(db, { tenantId, catalogue: await source.catalogue(), shapeLite: source.shapeLite, rebuild: true });
  }).catch(error => { st.loaded = null; logger.warn('[client-list-facts] warm-up failed', error.message); });
}

/** What this process holds, as a number that moves whenever a client's facts, or the clients themselves, change. */
const factsVersion = tenantId => stateOf(tenantId).version;

/** For the tests: forget what this process holds. */
function forget() {
  for (const st of tenants.values()) if (st.scheduled) clearTimeout(st.scheduled);
  tenants.clear(); lastWriteAt = 0; sharedWriteAt = 0; writerAt.clear();
}

/** For the tests: the refresh a list asked for, once it has run. */
async function settled(tenantId) {
  const st = stateOf(tenantId);
  for (let i = 0; i < 100 && (st.scheduled || st.refreshing); i++) {
    if (st.refreshing) await st.refreshing; else await new Promise(resolve => setTimeout(resolve, 50));
  }
}

module.exports = { MAX_AGE_MS, catalogueSignature, changesClientFacts, factsFor, factsVersion, forget, noteWrite, refreshFacts, settled, signatureSql, warm };
