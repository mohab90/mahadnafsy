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
// The client merge itself — names, numbers, the tables, the paid figure, mergeClient and undoClient — is lib/clientMerge.js, shared with the «دمج» button.
const { PAID_SQL, fold, samePerson, realNumber, clientTables, mergeClient, undoClient } = require('../lib/clientMerge');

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
