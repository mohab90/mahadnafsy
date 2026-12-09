'use strict';

const { clientOfLead, followClientIdentity } = require('./clientIdentityCopies');
const { pool } = require('./db');
const { uuidv4 } = require('./id');
const { normalizePhone, tryJson } = require('./helpers');
const { logLeadEventStrict } = require('./crm');
const logger = require('./logger');
const { syncLeadDealValue } = require('./leadDealValue');

function normalizedEmail(value) {
  return String(value || '').trim().toLowerCase();
}

function mergeJson(targetRaw, sourceRows) {
  const target = tryJson(targetRaw, {});
  const sources = sourceRows.map(row => tryJson(row.crm_json, {}));
  const merged = { ...sources.reduce((acc, crm) => ({ ...acc, ...crm }), {}), ...target };
  delete merged.communications;
  return merged;
}

function duplicateGroups(rows) {
  const parent = new Map(rows.map(row => [row.id, row.id]));
  const find = (id) => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root);
    while (parent.get(id) !== id) { const next = parent.get(id); parent.set(id, root); id = next; }
    return root;
  };
  const union = (a, b) => { const ra = find(a); const rb = find(b); if (ra !== rb) parent.set(rb, ra); };
  const phones = new Map();
  const emails = new Map();
  for (const row of rows) {
    const phone = normalizePhone(row.phone);
    const email = normalizedEmail(row.email);
    if (phone.length >= 7) { if (phones.has(phone)) union(row.id, phones.get(phone)); else phones.set(phone, row.id); }
    if (email) { if (emails.has(email)) union(row.id, emails.get(email)); else emails.set(email, row.id); }
  }
  const grouped = new Map();
  for (const row of rows) {
    const root = find(row.id);
    if (!grouped.has(root)) grouped.set(root, []);
    grouped.get(root).push(row);
  }
  return [...grouped.values()].filter(group => group.length > 1).map(group => {
    const ranked = [...group].sort((a, b) =>
      Number(b.score || 0) - Number(a.score || 0) ||
      Number(Boolean(b.client_code)) - Number(Boolean(a.client_code)) ||
      new Date(a.created_at || 0) - new Date(b.created_at || 0)
    );
    return { targetId: ranked[0].id, leads: ranked };
  });
}

// Reads every visible lead, a page at a time. This used to stop at the oldest
// 10,000 — with ~14k leads, a repeat among the newer ones was never detected,
// which is most of what the sheet importer and web forms create.
//
// Two passes, so the whole table is never held: the first reads only id, phone and email of every lead, a page at a time,
// and remembers the first lead of each phone identity and email; a lead that repeats one is a suspect. Every duplicate
// group is made of suspects only (two leads share a key, so both are), so the second pass reads the whole row of the
// suspects alone and groups them with duplicateGroups, which gives the groups the single full read gave. With the 520,000
// leads of production the full read was ~400 MB of row objects inside the API process; the keys are a fraction of it.
// FNV-1a over the key's UTF-16 units: a number to remember instead of the string. Two different keys can share one; that
// only makes an extra suspect, and the second pass groups the suspects by the real keys.
function keyHash(key) {
  let hash = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) { hash ^= key.charCodeAt(i); hash = Math.imul(hash, 0x01000193); }
  return hash >>> 0;
}

async function findLeadDuplicateGroups(tenantId, db = pool) {
  const PAGE = 5000;
  const ids = [];
  const phones = new Map();
  const emails = new Map();
  const suspects = new Set();
  const seen = (map, key, index) => {
    const hash = keyHash(key);
    if (map.has(hash)) { suspects.add(index); suspects.add(map.get(hash)); } else map.set(hash, index);
  };
  let cursor = null;
  for (;;) {
    const [page] = await db.query(
      `SELECT id,email,phone,created_at
         FROM leads WHERE tenant_id=? AND hidden=0 AND merged_into_lead_id IS NULL
          ${cursor ? 'AND (created_at > ? OR (created_at = ? AND id > ?))' : ''}
        ORDER BY created_at ASC, id ASC LIMIT ?`,
      cursor ? [tenantId, cursor.created_at, cursor.created_at, cursor.id, PAGE] : [tenantId, PAGE]
    );
    for (const row of page) {
      const index = ids.push(row.id) - 1;
      const phone = normalizePhone(row.phone);
      const email = normalizedEmail(row.email);
      if (phone.length >= 7) seen(phones, phone, index);
      if (email) seen(emails, email, index);
    }
    if (page.length < PAGE) break;
    cursor = page[page.length - 1];
  }
  if (!suspects.size) return [];
  const suspectIds = [...suspects].map(index => ids[index]);
  const rows = [];
  for (let i = 0; i < suspectIds.length; i += 1000) {
    const [chunk] = await db.query(
      `SELECT id,name,email,phone,status,score,client_code,created_at
         FROM leads WHERE tenant_id=? AND hidden=0 AND merged_into_lead_id IS NULL AND id IN (?)
        ORDER BY created_at ASC, id ASC`,
      [tenantId, suspectIds.slice(i, i + 1000)]
    );
    rows.push(...chunk);
  }
  // In the order the single read had them (oldest first), so the groups come out in the same order.
  rows.sort((a, b) => new Date(a.created_at || 0) - new Date(b.created_at || 0) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
  return duplicateGroups(rows);
}

async function listLeadMergeHistory(tenantId, limit = 50, db = pool) {
  const safeLimit = Math.min(Math.max(Number(limit) || 50, 1), 200);
  const [rows] = await db.query(
    `SELECT a.id,a.target_lead_id AS targetId,a.source_lead_id AS sourceId,a.actor,
            a.created_at AS createdAt,a.reverted_at AS revertedAt,a.reverted_by AS revertedBy,
            target.name AS targetName,source.name AS sourceName
       FROM lead_merge_audit a
       JOIN leads target ON target.id=a.target_lead_id AND target.tenant_id=a.tenant_id
       JOIN leads source ON source.id=a.source_lead_id AND source.tenant_id=a.tenant_id
      WHERE a.tenant_id=?
      ORDER BY a.created_at DESC LIMIT ?`,
    [tenantId, safeLimit]
  );
  return rows;
}

// Every row that names a lead, moved to the one that stays (and back): the messenger and WhatsApp conversations, the quotes, the requests and the warehouse certificates were left
// on the hidden card (2 Dec 2026). A new table with a lead_id belongs here (tests/everyLeadRelationIsMerged.integration.test.js).
const RELATIONS = Object.freeze([
  ['communications', 'lead_id'], ['lead_timeline', 'lead_id'], ['automation_log', 'lead_id'],
  ['drip_enrollments', 'lead_id'], ['inbox_conversations', 'linked_lead_id'], ['inbox_threads', 'lead_id'],
  ['retargeting_log', 'lead_id'], ['subscribers', 'lead_id'], ['support_tickets', 'lead_id'],
  ['tasks', 'related_lead_id'], ['crm_quotes', 'lead_id'], ['subscriber_requests', 'lead_id'],
  ['warehouse_sheet_certificates', 'lead_id'],
]);

async function mergeLeads({ tenantId, targetId, sourceIds, actor = null }) {
  const sources = [...new Set((sourceIds || []).map(String))].filter(id => id && id !== String(targetId));
  if (!tenantId || !targetId || !sources.length || sources.length > 100) {
    const error = new Error('targetId and 1-100 sourceIds are required'); error.statusCode = 400; throw error;
  }
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const ids = [String(targetId), ...sources];
    // Locked in a fixed order, sorted by id, so two merges that overlap cannot
    // deadlock. Unsorted, A→B and B→A running at the same moment each take the
    // lock the other is waiting for: the target is listed first, so opposing
    // merges request the same two rows in opposite sequences. Sorting means
    // every caller asks for them in the same sequence, and the second simply
    // waits.
    //
    // `ids` itself keeps its original order — the two lines below identify the
    // target and the sources by value, and reordering it would be a silent way
    // to merge into the wrong lead.
    const lockOrder = [...ids].sort();
    const [rows] = await conn.query(
      `SELECT * FROM leads WHERE tenant_id=? AND id IN (${lockOrder.map(() => '?').join(',')})
        ORDER BY id FOR UPDATE`,
      [tenantId, ...lockOrder]
    );
    const target = rows.find(row => String(row.id) === String(targetId));
    const sourceRows = rows.filter(row => sources.includes(String(row.id)));
    if (!target || sourceRows.length !== sources.length) {
      const error = new Error('One or more leads do not belong to this tenant'); error.statusCode = 404; throw error;
    }
    const interested = [...new Set([target, ...sourceRows].flatMap(row => {
      try { return JSON.parse(row.interested_course_ids_json || '[]'); } catch { return []; }
    }))];
    const notes = [...new Set([target.notes, ...sourceRows.map(row => row.notes)].filter(Boolean))].join('\n---\n');
    const fallback = (field) => target[field] || sourceRows.find(row => row[field])?.[field] || null;
    // A seller (and a customer-service owner) is an id and a name together, from one card: a kept card whose seller was a name only («walid», no id)
    // took the other card's id, which then showed as the other seller (10 Dec 2026). A lead keeps its seller.
    const owner = (idField, nameField) => {
      const holder = [target, ...sourceRows].find(row => row[idField] || row[nameField]);
      return holder ? [holder[idField] || null, holder[nameField] || null] : [null, null];
    };
    const [salesId, salesName] = owner('assigned_sales_id', 'assigned_sales_name');
    const [csId, csName] = owner('assigned_cs_id', 'assigned_cs_name');
    // The unique keys count hidden leads too, so a target taking a source's
    // phone or client code collided with the source still holding it — every
    // merge into a card with no number failed on uq_leads_tenant_phone (11 on
    // 28 Sep). The sources give theirs up first; the audit snapshot below keeps
    // them, and an unmerge gives them back.
    await conn.query(
      `UPDATE leads SET phone=NULL, client_code=NULL WHERE tenant_id=? AND id IN (${sources.map(() => '?').join(',')})`,
      [tenantId, ...sources]
    );
    await conn.query(
      `UPDATE leads SET name=?,email=?,phone=?,source=?,notes=?,client_code=?,assigned_sales_id=?,assigned_sales_name=?,
         assigned_cs_id=?,assigned_cs_name=?,branch=?,interest_level=?,interested_course_ids_json=?,crm_json=?,
         deal_value=?,score=?,updated_at=NOW()
       WHERE id=? AND tenant_id=?`,
      [fallback('name') || '', fallback('email'), fallback('phone'), fallback('source'), notes || null,
        fallback('client_code'), salesId, salesName,
        csId, csName, fallback('branch'), fallback('interest_level'),
        JSON.stringify(interested), JSON.stringify(mergeJson(target.crm_json, sourceRows)),
        Math.max(...[target, ...sourceRows].map(row => Number(row.deal_value) || 0)),
        Math.max(...[target, ...sourceRows].map(row => Number(row.score) || 0)), targetId, tenantId]
    );
    for (const source of sourceRows) {
      const relations = {};
      for (const [table, column] of RELATIONS) {
        const [related] = await conn.query(
          `SELECT id FROM ${table} WHERE tenant_id=? AND ${column}=? FOR UPDATE`,
          [tenantId, source.id]
        );
        relations[table] = related.map(row => row.id);
        await conn.query(
          `UPDATE ${table} SET ${column}=? WHERE tenant_id=? AND ${column}=?`,
          [targetId, tenantId, source.id]
        );
      }
      // The reps' own WhatsApp chats have no id: they are named by the rep and the number.
      const [chats] = await conn.query('SELECT staff_id, jid FROM wa_web_chats WHERE tenant_id=? AND lead_id=? FOR UPDATE', [tenantId, source.id]);
      relations.wa_web_chats = (chats || []).map(chat => [chat.staff_id, chat.jid]);
      await conn.query('UPDATE wa_web_chats SET lead_id=? WHERE tenant_id=? AND lead_id=?', [targetId, tenantId, source.id]);
      await conn.query(
        'UPDATE leads SET hidden=1, merged_into_lead_id=?, updated_at=NOW() WHERE id=? AND tenant_id=?',
        [targetId, source.id, tenantId]
      );
      await conn.query(
        `INSERT INTO lead_merge_audit (id,tenant_id,target_lead_id,source_lead_id,actor,snapshot_json)
         VALUES (?,?,?,?,?,?)`,
        [uuidv4(), tenantId, targetId, source.id, actor, JSON.stringify({ lead: source, relations })]
      );
    }
    // The merged lead of a client carries the client's name and number, whichever card they came from.
    const client = await clientOfLead(conn, { tenantId, leadId: targetId });
    if (client) await followClientIdentity(conn, { tenantId, subscriberId: client.id });
    await conn.query(
      `INSERT INTO lead_timeline (id,tenant_id,lead_id,event_type,description,meta_json,at)
       VALUES (?,?,?,'merged',?,?,NOW())`,
      [uuidv4(), tenantId, targetId, `Merged ${sourceRows.length} duplicate lead(s)`, JSON.stringify({ sourceIds: sources, actor })]
    );
    await conn.commit();

    // What the merged record is worth, derived rather than chosen.
    //
    // The update above takes Math.max of the rows' deal_value, so a customer
    // who had bought twice came out worth the larger purchase. Summing would be
    // wrong the other way: two duplicate cards of one person can each carry
    // that person's whole total, and adding them invents money. The payments
    // are the only answer that is right in both cases, and every subscriber the
    // merge just moved onto this lead is now attached to it.
    //
    // After the commit, and best-effort: the merge itself is done, and a value
    // that cannot be recomputed is stale, not wrong — the next payment syncs it.
    try {
      const [movedSubscribers] = await pool.query(
        'SELECT id FROM subscribers WHERE tenant_id=? AND lead_id=? AND deleted_at IS NULL',
        [tenantId, targetId],
      );
      for (const subscriber of movedSubscribers) {
        await syncLeadDealValue(pool, subscriber.id, tenantId);
      }
    } catch (error) {
      logger.warn('[leadMerge] deal value not re-derived after merge', { targetId, error: error.message });
    }

    return { targetId, merged: sourceRows.length, sourceIds: sources };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally { conn.release(); }
}

async function unmergeLead({ tenantId, sourceId, actor = null }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[audit]] = await conn.query(
      `SELECT * FROM lead_merge_audit
       WHERE tenant_id=? AND source_lead_id=? AND reverted_at IS NULL
       LIMIT 1 FOR UPDATE`,
      [tenantId, sourceId]
    );
    if (!audit) {
      const error = new Error('Active merge audit not found'); error.statusCode = 404; throw error;
    }
    const snapshot = tryJson(audit.snapshot_json, {});
    if (!snapshot.relations || !snapshot.lead) {
      const error = new Error('Legacy merge cannot be safely reversed automatically'); error.statusCode = 409; throw error;
    }
    const [[source]] = await conn.query(
      `SELECT id,merged_into_lead_id FROM leads
       WHERE tenant_id=? AND id=? AND hidden=1 LIMIT 1 FOR UPDATE`,
      [tenantId, sourceId]
    );
    if (!source || String(source.merged_into_lead_id) !== String(audit.target_lead_id)) {
      const error = new Error('Merged source lead state is inconsistent'); error.statusCode = 409; throw error;
    }
    const relationColumns = Object.fromEntries(RELATIONS);
    for (const [table, ids] of Object.entries(snapshot.relations)) {
      const column = relationColumns[table];
      if (!column || !Array.isArray(ids) || !ids.length) continue;
      await conn.query(
        `UPDATE ${table} SET ${column}=?
         WHERE tenant_id=? AND ${column}=? AND id IN (${ids.map(() => '?').join(',')})`,
        [sourceId, tenantId, audit.target_lead_id, ...ids]
      );
    }
    for (const [staffId, jid] of snapshot.relations.wa_web_chats || []) {
      await conn.query('UPDATE wa_web_chats SET lead_id=? WHERE tenant_id=? AND staff_id=? AND jid=? AND lead_id=?', [sourceId, tenantId, staffId, jid, audit.target_lead_id]);
    }
    await conn.query(
      'UPDATE leads SET hidden=0,merged_into_lead_id=NULL,updated_at=NOW() WHERE id=? AND tenant_id=?',
      [sourceId, tenantId]
    );
    // The phone and client code it gave up on merging, unless another lead —
    // usually the target — holds them now.
    for (const field of ['phone', 'client_code']) {
      const value = snapshot.lead[field];
      if (!value) continue;
      const [[holder]] = await conn.query(
        `SELECT id FROM leads WHERE tenant_id=? AND ${field}=? AND id<>? LIMIT 1`,
        [tenantId, value, sourceId]
      );
      if (!holder) {
        await conn.query(`UPDATE leads SET ${field}=? WHERE id=? AND tenant_id=?`, [value, sourceId, tenantId]);
      }
    }
    await conn.query(
      'UPDATE lead_merge_audit SET reverted_at=NOW(),reverted_by=? WHERE id=? AND tenant_id=?',
      [actor, audit.id, tenantId]
    );
    await logLeadEventStrict(
      sourceId, 'merge_reverted', 'Duplicate merge reverted',
      { targetId: audit.target_lead_id, actor }, tenantId, conn
    );
    await conn.commit();
    return { sourceId, targetId: audit.target_lead_id, reverted: true };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally { conn.release(); }
}

module.exports = {
  duplicateGroups,
  findLeadDuplicateGroups,
  listLeadMergeHistory,
  mergeLeads,
  RELATIONS,
  unmergeLead,
};
