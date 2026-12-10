/**
 * The duplicates the one phone format found (3 Dec 2026), merged the owner's way. Owner-run, report first.
 *
 * The owner, 3 Dec 2026: «دول لازم يتمسحوا لانهم ارقام مكررة ولو حسابات بردو الحسابات تتسمح لانها مكررة … هنعمل دمج ذكي بين الحسابات في حساب واحد يعني لو كل حساب في
 * كورس معين جمعهم في حساب واحد بمدفوعاتهم وانقل كل التعامل علي حساب ولحد ولو العميل كل حساب له رقم فيه خلي حساب واحد فيه رقمين ,,,, ولو نفس الكورس مشترك في الحسابين خد
 * الحساب اللى مدفوعاته اكبر».
 *
 *   clients   two client files on one number (tools/one-phone-format.cjs clashes) become one: the live file that paid the most keeps everything — every payment,
 *             course, certificate, ticket, instalment and history row of the other is moved onto it (a row the kept file already has for the same course stays where it
 *             was, so the file that paid more decides that course). The other's number, e-mail, code and login fill what the kept file lacks; a second number becomes
 *             its «رقم تاني». The other file is closed (deleted_at), never erased: erasing a client erases their payments (the foreign keys cascade).
 *   leads     two leads on one number are merged by the system's own merge (lib/leadMerge.js — undone from «سجل الدمج»); a lead keeps its seller.
 *   logins    a client with two site logins (the staff's and the one they made themselves) keeps one: the one they sign in with, else the one with a real e-mail, else
 *             the one linked to the file. The other is removed, with its sessions and devices; the file points at the one kept. Staff logins are never touched.
 *
 * Never merged: two different first names on one number (a family shares a phone), a number that is not a real one (01000000000), and test files.
 *
 *   node tools/merge-duplicates-3dec.cjs                       # the report: every group and what would happen. Writes nothing.
 *   node tools/merge-duplicates-3dec.cjs --apply               # do it; a JSON backup of every row touched is written first, next to where it is run
 *   add --by-digits                                            # group by the last nine digits instead (one number written in two spellings)
 *   node tools/merge-duplicates-3dec.cjs --undo <backup.json>  # put the clients and the logins back (the leads: «سجل الدمج» → فك الدمج)
 *
 * Reads the .env beside the api (the server's own, when run on the server).
 */
'use strict';

const fs = require('fs');
const path = require('path');

const PLACEHOLDER_EMAIL = /@(mahad\.com|mahadnafsy\.com|mahadnfsy\.com|lead\.local|email\.com|mahad\.local|mahad\.test)$|@(gmil|gamil|gamail|gmial)\.com$|\.con$|\.coma$|\.coms$/i;
const TEST_NAME = /\b(qa|test)\b|تجريبي|اختبار|كلود|@/i;
const fold = value => String(value || '').trim()
  .replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').toLowerCase();
const firstName = value => fold(value).split(' ')[0] || '';
function distance(a, b) {
  const row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i += 1) {
    let previous = row[0]; row[0] = i;
    for (let j = 1; j <= b.length; j += 1) {
      const kept = row[j];
      row[j] = Math.min(row[j] + 1, row[j - 1] + 1, previous + (a[i - 1] === b[j - 1] ? 0 : 1));
      previous = kept;
    }
  }
  return row[b.length];
}
/** One person by name: the same first name, folded (أمل / امل), or one letter apart (كيرولس / كيرلس). */
function samePerson(a, b) {
  const x = firstName(a); const y = firstName(b);
  if (!x || !y || TEST_NAME.test(a) || TEST_NAME.test(b)) return false;
  // A short first name one letter apart is one person only when the rest of the name is the same (محم سيد محمد / محمد سيد محمد).
  const rest = value => fold(value).split(' ').slice(1).join(' ');
  return x === y || (distance(x, y) <= 1 && ((x.length >= 4 && y.length >= 4) || (rest(a) && rest(a) === rest(b))));
}
const realNumber = phone => {
  const digits = String(phone || '').replace(/\D/g, '');
  return digits.length >= 9 && !/0{5,}/.test(digits) && !/^(\d)\1+$/.test(digits.slice(-9));
};

/** Groups of ids per table that share one number in the one shape: Map<table, string[][]>. */
async function duplicateGroups(db, tenantId) {
  const { planPhoneFormat } = require('./one-phone-format.cjs');
  const { clashes } = await planPhoneFormat(db, tenantId);
  const byKey = new Map();
  for (const clash of clashes) {
    const key = `${clash.table}|${clash.to}`;
    if (!byKey.has(key)) byKey.set(key, { table: clash.table, number: clash.to, ids: new Set() });
    byKey.get(key).ids.add(String(clash.id)); byKey.get(key).ids.add(String(clash.heldBy));
  }
  return [...byKey.values()].map(group => ({ ...group, ids: [...group.ids] }));
}

/** The tables that hold a client by id, with their primary key and whether they carry tenant_id (an inbox conversation names its client in linked_subscriber_id). */
async function clientTables(db) {
  const [columns] = await db.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.COLUMNS
      WHERE TABLE_SCHEMA = DATABASE() AND ((COLUMN_NAME IN ('subscriber_id', 'linked_subscriber_id') AND TABLE_NAME <> 'subscribers') OR (TABLE_NAME = 'crm_commissions' AND COLUMN_NAME = 'client_id'))`);
  const [keys] = await db.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS c FROM information_schema.KEY_COLUMN_USAGE WHERE TABLE_SCHEMA = DATABASE() AND CONSTRAINT_NAME = 'PRIMARY' ORDER BY ORDINAL_POSITION`);
  const [tenants] = await db.query(`SELECT TABLE_NAME AS t FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND COLUMN_NAME = 'tenant_id'`);
  const tenanted = new Set(tenants.map(row => row.t));
  const [views] = await db.query(`SELECT TABLE_NAME AS t FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE <> 'BASE TABLE'`);
  const isView = new Set(views.map(row => row.t));
  return columns.filter(row => !isView.has(row.t)).map(row => ({
    table: row.t, column: row.c, tenant: tenanted.has(row.t), key: keys.filter(key => key.t === row.t).map(key => key.c),
  })).filter(spec => spec.key.length);
}

// The payments, and what was paid before the system (client_item_money.prior_paid — the old sheets' money: «ورده» paid 4,140 that way and nothing in payments).
const PAID_SQL = `((SELECT COALESCE(SUM(COALESCE(p.amount_egp, p.amount)), 0) FROM payments p WHERE p.subscriber_id = s.id AND p.deleted_at IS NULL AND COALESCE(NULLIF(p.status, ''), 'paid') = 'paid')
  + (SELECT COALESCE(SUM(m.prior_paid), 0) FROM client_item_money m WHERE m.subscriber_id = s.id))`;

/** The plan for the client files: [{ number, keep, merge: [ids], skipped?: why, people }]. */
async function planClients(db, tenantId, groups) {
  const plans = [];
  for (const group of groups.filter(entry => entry.table === 'subscribers')) {
    const [rows] = await db.query(
      `SELECT s.id, s.client_code, s.name, s.branch, s.phone, s.phone2, s.email, s.firebase_uid, s.lead_id, s.created_at, s.deleted_at, ${PAID_SQL} AS paid
         FROM subscribers s WHERE s.tenant_id = ? AND s.id IN (?)`, [tenantId, group.ids]);
    const people = rows.map(row => ({ id: row.id, code: row.client_code, name: row.name, branch: row.branch, paid: Math.round(Number(row.paid) || 0), closed: Boolean(row.deleted_at) }));
    if (!realNumber(group.number)) { plans.push({ number: group.number, skipped: 'رقم وهمي', people }); continue; }
    const live = rows.filter(row => !row.deleted_at);
    if (!live.length) { plans.push({ number: group.number, skipped: 'كلهم مقفولين', people }); continue; }
    const keep = [...live].sort((a, b) => Number(b.paid) - Number(a.paid) || Number(Boolean(b.firebase_uid)) - Number(Boolean(a.firebase_uid))
      || Number(Boolean(b.client_code)) - Number(Boolean(a.client_code)) || new Date(a.created_at) - new Date(b.created_at))[0];
    const merge = rows.filter(row => row.id !== keep.id && samePerson(keep.name, row.name)).map(row => row.id);
    const apart = rows.filter(row => row.id !== keep.id && !merge.includes(row.id)).map(row => row.id);
    if (!merge.length) { plans.push({ number: group.number, skipped: 'أسماء مختلفة (غالباً أهل على نفس الرقم)', people }); continue; }
    plans.push({ number: group.number, keep: keep.id, merge, apart, people });
  }
  return plans;
}

/** The plan for the leads: [{ number, target, sources, skipped? }]. */
async function planLeads(db, tenantId, groups) {
  const plans = [];
  for (const group of groups.filter(entry => entry.table === 'leads')) {
    const [rows] = await db.query(
      `SELECT id, name, score, client_code, assigned_sales_id, created_at, hidden, merged_into_lead_id FROM leads WHERE tenant_id = ? AND id IN (?)`, [tenantId, group.ids]);
    if (!realNumber(group.number)) { plans.push({ number: group.number, skipped: 'رقم وهمي', ids: group.ids }); continue; }
    const live = rows.filter(row => !Number(row.hidden) && !row.merged_into_lead_id);
    if (live.length < 2) { plans.push({ number: group.number, skipped: 'واحد بس ظاهر', ids: group.ids }); continue; }
    const ranked = [...live].sort((a, b) => Number(Boolean(b.client_code)) - Number(Boolean(a.client_code)) || Number(Boolean(b.assigned_sales_id)) - Number(Boolean(a.assigned_sales_id))
      || Number(b.score || 0) - Number(a.score || 0) || new Date(a.created_at) - new Date(b.created_at));
    const target = ranked[0];
    const sources = ranked.slice(1).filter(row => samePerson(target.name, row.name) || !fold(row.name) || !fold(target.name)).map(row => row.id);
    if (!sources.length) { plans.push({ number: group.number, skipped: 'أسماء مختلفة', ids: group.ids }); continue; }
    plans.push({ number: group.number, target: target.id, sources, names: ranked.map(row => row.name) });
  }
  return plans;
}

const scoreLogin = user => (Number(user.logins) || 0) * 1000 + (user.email && !PLACEHOLDER_EMAIL.test(user.email) ? 100 : 0) + (user.linked ? 10 : 0);

/** The plan for the logins: [{ client, code, keep, remove: [ids], users }] — a client whose number no other live client holds, with more than one login. */
async function planLogins(db, tenantId) {
  const [rows] = await db.query(
    `SELECT s.id AS client, s.client_code AS code, s.firebase_uid, u.id AS user_id, u.email, u.phone, u.created_at,
            GREATEST(COALESCE(u.login_count, 0), (SELECT COUNT(*) FROM login_history h WHERE h.user_id = u.id)) AS logins
       FROM subscribers s
       JOIN users u ON u.tenant_id = s.tenant_id AND LOWER(COALESCE(u.role, 'user')) IN ('user', 'client')
        AND NOT EXISTS (SELECT 1 FROM staff st WHERE st.tenant_id = u.tenant_id AND (st.id = u.id OR st.email = u.email))
        AND (u.id = s.firebase_uid OR (u.phone IS NOT NULL AND u.phone <> '' AND (u.phone = s.phone OR u.phone = s.phone2)))
      WHERE s.tenant_id = ? AND s.deleted_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM subscribers o WHERE o.tenant_id = s.tenant_id AND o.id <> s.id AND o.deleted_at IS NULL AND o.phone = s.phone AND s.phone IS NOT NULL AND s.phone <> '')`,
    [tenantId]);
  const byClient = new Map();
  for (const row of rows) {
    if (!byClient.has(row.client)) byClient.set(row.client, { client: row.client, code: row.code, firebase: row.firebase_uid, users: new Map() });
    byClient.get(row.client).users.set(row.user_id, { id: row.user_id, email: row.email, phone: row.phone, logins: Number(row.logins) || 0, linked: row.user_id === row.firebase_uid });
  }
  // A login held by two clients is left alone: whose it is, is not ours to guess.
  const holders = new Map();
  for (const entry of byClient.values()) for (const id of entry.users.keys()) holders.set(id, (holders.get(id) || 0) + 1);
  const plans = [];
  for (const entry of byClient.values()) {
    const users = [...entry.users.values()].filter(user => holders.get(user.id) === 1);
    if (users.length < 2) continue;
    const ranked = users.sort((a, b) => scoreLogin(b) - scoreLogin(a));
    plans.push({ client: entry.client, code: entry.code, keep: ranked[0].id, remove: ranked.slice(1).map(user => user.id), users: ranked });
  }
  return plans;
}

/**
 * The same groups by the last nine digits, among live rows: one person written «01066016464» and «1066016464», «966556836791» and «9660556836791», «p:+20…»
 * and «01…» — spellings the one phone format leaves apart (3 Dec 2026, the owner: «ازاي الرقم مكرر واحنا بنمنع تكرار الرقم»).
 */
async function digitGroups(db, tenantId) {
  const key = column => `RIGHT(REGEXP_REPLACE(COALESCE(${column}, ''), '[^0-9]', ''), 9)`;
  const groups = [];
  for (const [table, live] of [['subscribers', 'deleted_at IS NULL'], ['leads', 'deleted_at IS NULL AND merged_into_lead_id IS NULL']]) {
    const [rows] = await db.query(
      `SELECT ${key('phone')} AS number, GROUP_CONCAT(id) AS ids FROM ${table} WHERE tenant_id = ? AND ${live} AND LENGTH(${key('phone')}) = 9
        GROUP BY number HAVING COUNT(*) > 1`, [tenantId]);
    for (const row of rows) groups.push({ table, number: row.number, ids: String(row.ids).split(',') });
  }
  return groups;
}

async function plan(db, tenantId) {
  const groups = process.argv.includes('--by-digits') ? await digitGroups(db, tenantId) : await duplicateGroups(db, tenantId);
  return { clients: await planClients(db, tenantId, groups), leads: await planLeads(db, tenantId, groups) };
}

/** Merges one client file into another inside `conn`'s transaction; returns its backup. */
async function mergeClient(conn, { tenantId, keepId, mergeId, tables, actor, reason = 'نفس الرقم' }) {
  const [[keep]] = await conn.query('SELECT * FROM subscribers WHERE tenant_id = ? AND id = ? FOR UPDATE', [tenantId, keepId]);
  const [[gone]] = await conn.query('SELECT * FROM subscribers WHERE tenant_id = ? AND id = ? FOR UPDATE', [tenantId, mergeId]);
  if (!keep || !gone) throw new Error(`client missing: ${keepId} / ${mergeId}`);
  const backup = { keep, gone, moved: [] };
  // A file staff had already closed moves nothing: its payments were mostly typed again on the live file (the 900 of 30 Sep in both «أمل رجب» files, 3 Dec
  // 2026), and moving them would count that money twice. It only gives up its number, which is what kept the one phone format from finishing.
  const closed = Boolean(gone.deleted_at);
  for (const spec of closed ? [] : tables) {
    const where = `${spec.column} = ?${spec.tenant ? ' AND tenant_id = ?' : ''}`;
    const params = [mergeId, ...(spec.tenant ? [tenantId] : [])];
    const [rows] = await conn.query(`SELECT * FROM ${spec.table} WHERE ${where}`, params);
    if (!rows.length) continue;
    await conn.query(`UPDATE IGNORE ${spec.table} SET ${spec.column} = ? WHERE ${where}`, [keepId, ...params]);
    const [[{ left }]] = await conn.query(`SELECT COUNT(*) AS \`left\` FROM ${spec.table} WHERE ${where}`, params);
    backup.moved.push({ table: spec.table, column: spec.column, key: spec.key, rows, left: Number(left) });
  }
  // What the kept file lacks, from the other: its code, e-mail, login and lead (the other gives each up first: they are unique), and its number as the second one.
  const set = {};
  const take = async (column) => {
    if (keep[column] || !gone[column]) return;
    await conn.query(`UPDATE subscribers SET ${column} = NULL WHERE tenant_id = ? AND id = ?`, [tenantId, mergeId]);
    set[column] = gone[column];
  };
  // The client's code goes to the live file even from a closed one (the live «ملك محمد محمود» was left with none, 3 Dec 2026).
  for (const column of closed ? ['client_code'] : ['client_code', 'email', 'firebase_uid', 'lead_id']) await take(column);
  // One number in two spellings (01041789591 / 1041789591, 966559962105 / 559962105) is one number, not a second one.
  const last9 = number => String(number || '').replace(/\D/g, '').slice(-9);
  const keptNumbers = new Set([keep.phone, keep.phone2].filter(Boolean).map(last9));
  const second = closed ? null : [gone.phone, gone.phone2].filter(Boolean).map(String).find(number => !keptNumbers.has(last9(number)) && realNumber(number));
  // A kept file with no number at all takes the other's as its first (the second sat filled under an empty first: 10 Dec 2026, files imported twice, once without the number).
  if (second && !keep.phone) set.phone = second;
  else if (!keep.phone2 && second) set.phone2 = second;
  // The other file's notes are added under the kept file's own, once.
  if (!closed && String(gone.notes || '').trim() && !String(keep.notes || '').includes(String(gone.notes).trim())) {
    set.notes = [keep.notes, gone.notes].map(note => String(note || '').trim()).filter(Boolean).join('\n---\n');
  }
  // The merged file gives up its number: it lives on in the kept file, and holding it blocked the one phone format.
  await conn.query('UPDATE subscribers SET phone = NULL WHERE tenant_id = ? AND id = ?', [tenantId, mergeId]);
  if (Object.keys(set).length) {
    await conn.query(`UPDATE subscribers SET ${Object.keys(set).map(column => `${column} = ?`).join(', ')} WHERE tenant_id = ? AND id = ?`, [...Object.values(set), tenantId, keepId]);
  }
  // The closed file names the one it went into: a login still tied to it signs in to that one (lib/subscriberIdentity.js).
  await conn.query('UPDATE subscribers SET deleted_at = COALESCE(deleted_at, NOW()), merged_into_id = ? WHERE tenant_id = ? AND id = ?', [keepId, tenantId, mergeId]);
  await conn.query('DELETE FROM client_list_facts WHERE tenant_id = ? AND subscriber_id IN (?, ?)', [tenantId, keepId, mergeId]).catch(() => {});
  const { logClientEvent } = require('../lib/clientHistory');
  await logClientEvent(conn, { tenantId, subscriberId: keepId, action: 'merged', actor, label: `اتدمج معاه ملف مكرر ${gone.client_code || gone.name || mergeId} (${reason}) — مدفوعاته وكورساته اتنقلت هنا` }).catch(() => {});
  await logClientEvent(conn, { tenantId, subscriberId: mergeId, action: 'merged', actor, label: `اتدمج في ${keep.client_code || keep.name || keepId} واتقفل` }).catch(() => {});
  return { ...backup, set, closed };
}

/** Puts one merge back from its backup: the moved rows to the other file, both files' columns as they were. */
async function undoClient(conn, tenantId, entry) {
  for (const moved of entry.moved) {
    for (const row of moved.rows) {
      const keyColumns = moved.key;
      const values = keyColumns.map(column => (column === moved.column ? entry.keep.id : row[column]));
      await conn.query(`UPDATE IGNORE ${moved.table} SET ${moved.column} = ? WHERE ${keyColumns.map(column => `${column} = ?`).join(' AND ')}`, [entry.gone.id, ...values]);
    }
  }
  // The unique columns are emptied on both first, so giving each its own back never collides.
  for (const row of [entry.gone, entry.keep]) {
    await conn.query('UPDATE subscribers SET client_code = NULL, email = NULL, firebase_uid = NULL, lead_id = NULL WHERE tenant_id = ? AND id = ?', [tenantId, row.id]);
  }
  for (const row of [entry.gone, entry.keep]) {
    await conn.query('UPDATE subscribers SET client_code = ?, email = ?, firebase_uid = ?, lead_id = ?, phone = ?, phone2 = ?, notes = ?, deleted_at = ?, merged_into_id = ? WHERE tenant_id = ? AND id = ?',
      [row.client_code, row.email, row.firebase_uid, row.lead_id, row.phone, row.phone2, row.notes ?? null, row.deleted_at ? new Date(row.deleted_at) : null, row.merged_into_id || null, tenantId, row.id]);
  }
}

/** Removes the extra logins of one client; returns the backup of what was removed. */
async function mergeLogins(conn, { tenantId, entry }) {
  const [users] = await conn.query("SELECT * FROM users WHERE tenant_id = ? AND id IN (?) AND LOWER(COALESCE(role, 'user')) IN ('user', 'client') FOR UPDATE", [tenantId, entry.remove]);
  const [[client]] = await conn.query('SELECT id, firebase_uid, phone FROM subscribers WHERE tenant_id = ? AND id = ? FOR UPDATE', [tenantId, entry.client]);
  const ids = users.map(user => user.id);
  const backup = { client: client.id, firebase_uid: client.firebase_uid, keep: entry.keep, users, sessions: [], devices: [] };
  if (!ids.length) return backup;
  for (const table of ['user_sessions', 'customer_devices']) {
    const [rows] = await conn.query(`SELECT * FROM ${table} WHERE user_id IN (?)`, [ids]).catch(() => [[]]);
    backup[table === 'user_sessions' ? 'sessions' : 'devices'] = rows;
    await conn.query(`DELETE FROM ${table} WHERE user_id IN (?)`, [ids]).catch(() => {});
  }
  await conn.query('DELETE FROM users WHERE tenant_id = ? AND id IN (?)', [tenantId, ids]);
  if (client.firebase_uid !== entry.keep) await conn.query('UPDATE subscribers SET firebase_uid = ? WHERE tenant_id = ? AND id = ?', [entry.keep, tenantId, client.id]);
  // The kept login answers the client's number too, once no other login holds it.
  const [[kept]] = await conn.query('SELECT phone FROM users WHERE tenant_id = ? AND id = ?', [tenantId, entry.keep]);
  if (kept && !kept.phone && client.phone) {
    const [[taken]] = await conn.query('SELECT id FROM users WHERE tenant_id = ? AND phone = ? LIMIT 1', [tenantId, client.phone]);
    if (!taken) await conn.query('UPDATE users SET phone = ? WHERE tenant_id = ? AND id = ?', [client.phone, tenantId, entry.keep]);
    backup.phoneGiven = !taken;
  }
  return backup;
}

// A backup went through JSON: its dates came back as ISO text, which a DATETIME column refuses (or IGNORE turns into zeros).
const asStored = value => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(value) ? new Date(value) : value);

async function undoLogins(conn, tenantId, entry) {
  const insert = async (table, rows) => {
    for (const row of rows) {
      const columns = Object.keys(row);
      await conn.query(`INSERT IGNORE INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, columns.map(column => asStored(row[column])));
    }
  };
  if (entry.phoneGiven) await conn.query('UPDATE users SET phone = NULL WHERE tenant_id = ? AND id = ?', [tenantId, entry.keep]);
  await insert('users', entry.users);
  await insert('user_sessions', entry.sessions || []).catch(() => {});
  await insert('customer_devices', entry.devices || []).catch(() => {});
  await conn.query('UPDATE subscribers SET firebase_uid = ? WHERE tenant_id = ? AND id = ?', [entry.firebase_uid, tenantId, entry.client]);
}

module.exports = { PAID_SQL, fold, plan, planClients, planLeads, planLogins, duplicateGroups, clientTables, mergeClient, undoClient, mergeLogins, undoLogins, samePerson, realNumber, scoreLogin };

if (require.main === module) {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
  const apply = process.argv.includes('--apply');
  const undoAt = process.argv.indexOf('--undo');
  const actor = 'أداة دمج المكررين (3 ديسمبر)';
  (async () => {
    const { pool } = require('../lib/db');
    try {
      if (undoAt > -1) {
        const backup = JSON.parse(fs.readFileSync(process.argv[undoAt + 1], 'utf8'));
        const conn = await pool.getConnection();
        try {
          await conn.beginTransaction();
          for (const entry of [...(backup.logins || [])].reverse()) await undoLogins(conn, TENANT, entry);
          for (const entry of [...(backup.clients || [])].reverse()) await undoClient(conn, TENANT, entry);
          await conn.commit();
        } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
        console.log(`put back: ${backup.clients?.length || 0} client merges, ${backup.logins?.length || 0} logins. The leads: «سجل الدمج» → فك الدمج.`);
        return;
      }
      const { clients, leads } = await plan(pool, TENANT);
      const toMerge = clients.filter(entry => entry.keep);
      console.log(`== client files on one number: ${clients.length} groups, ${toMerge.length} to merge`);
      for (const entry of clients) {
        const names = entry.people.map(person => `${person.code || '—'} ${person.name} [${person.branch}${person.closed ? ', مقفول' : ''}] دفع ${person.paid}`).join('  |  ');
        console.log(entry.keep ? `  MERGE ${entry.number}: keep ${entry.people.find(person => person.id === entry.keep)?.code || entry.keep} ← ${entry.merge.length}  ::  ${names}` : `  SKIP  ${entry.number} (${entry.skipped})  ::  ${names}`);
      }
      const leadMerges = leads.filter(entry => entry.target);
      console.log(`== leads on one number: ${leads.length} groups, ${leadMerges.length} to merge, ${leads.length - leadMerges.length} left`);
      if (!apply) {
        // The logins are planned on the files as they are now; after the client merges there can be more.
        const logins = await planLogins(pool, TENANT);
        console.log(`== clients with more than one site login: ${logins.length}`);
        for (const entry of logins.slice(0, 40)) console.log(`  ${entry.code || entry.client}: keep ${entry.users[0].email || entry.users[0].phone || entry.keep} (${entry.users[0].logins} دخول) — remove ${entry.users.slice(1).map(user => `${user.email || user.phone || user.id} (${user.logins})`).join(', ')}`);
        console.log('\nreport only — nothing was written. Add --apply to do it.');
        return;
      }
      const file = path.join(process.cwd(), `merge-duplicates-backup-${Date.now()}.json`);
      const backup = { at: new Date().toISOString(), clients: [], logins: [], leads: [] };
      const save = () => fs.writeFileSync(file, JSON.stringify(backup));
      save();
      const tables = await clientTables(pool);
      for (const entry of toMerge) {
        for (const mergeId of entry.merge) {
          const conn = await pool.getConnection();
          try {
            await conn.beginTransaction();
            backup.clients.push(await mergeClient(conn, { tenantId: TENANT, keepId: entry.keep, mergeId, tables, actor }));
            await conn.commit(); save();
          } catch (error) { await conn.rollback(); console.log(`  client ${mergeId} → ${entry.keep} failed: ${error.message}`); } finally { conn.release(); }
        }
      }
      const { mergeLeads } = require('../lib/leadMerge');
      for (const entry of leadMerges) {
        try { await mergeLeads({ tenantId: TENANT, targetId: entry.target, sourceIds: entry.sources, actor }); backup.leads.push(entry); save(); } catch (error) { console.log(`  lead ${entry.target} failed: ${error.message}`); }
      }
      // A login the client has signed in with is not removed without --all-logins: they would be locked out of it, and the kept one may be a staff-made
      // address they never learnt. Those are listed for the owner.
      const allLogins = process.argv.includes('--all-logins');
      // --skip=C1,C2: client codes whose logins stay as they are (the QA test client, say).
      const skip = new Set((process.argv.find(arg => arg.startsWith('--skip=')) || '').slice(7).split(',').filter(Boolean));
      for (const entry of await planLogins(pool, TENANT)) {
        if (skip.has(entry.code)) { console.log(`  logins of ${entry.code} left: --skip`); continue; }
        if (!allLogins && entry.users.slice(1).some(user => user.logins > 0)) { console.log(`  logins of ${entry.code || entry.client} left: both are used`); continue; }
        const conn = await pool.getConnection();
        try {
          await conn.beginTransaction();
          backup.logins.push(await mergeLogins(conn, { tenantId: TENANT, entry }));
          await conn.commit(); save();
        } catch (error) { await conn.rollback(); console.log(`  logins of ${entry.client} failed: ${error.message}`); } finally { conn.release(); }
      }
      console.log(`done: ${backup.clients.length} client files merged, ${backup.leads.length} lead groups merged, ${backup.logins.length} clients left with one login. backup: ${file}   (undo: node tools/merge-duplicates-3dec.cjs --undo ${file})`);
    } finally { await pool.end(); }
  })().catch(error => { console.error(error.message); process.exit(1); });
}
