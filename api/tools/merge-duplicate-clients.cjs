/**
 * Duplicate client files (subscribers), merged into one — dry run first. 10 Dec 2026, the owner: «في كميه عملاء مكررة رهيبه داخل السيستم لازم نعمل مسح ودمج لاكثر العملاء».
 *
 * One person is found by what is theirs alone: the same number in any spelling (first or second number, lib/phoneNumber.js), the same real e-mail, the same national
 * id, the same lead — or the same whole name (three words at least) where one of the files has no number of its own (the sheets imported the Dokki and the old online
 * data twice, once without the number). Every group is listed with the file kept and why; nothing is merged that is not plainly one person:
 *
 *   family        two first names on one number (a family shares a phone): left apart.
 *   review        the same first name only, a short name (two words), or the same name on two different numbers: left apart for a person to look at; the same name
 *                 of four words or more on two numbers is merged only with --with-different-numbers.
 *   two logins    both files have a site login: left apart (whose login stays is the client's to say).
 *   two branches  the files are in الدقي and the online: left apart — the three client tabs stay separate, so which tab the client belongs to is the owner's.
 *   two markets   two online markets (مصر / السعودية / برة): one tab but two currencies — left apart too.
 *   التجمع        the branch is stopped: nothing is merged into a file of it.
 *   shared        a number shared on purpose (lib/phoneDuplicates.js sharedPhoneSlot): left apart.
 *   old money     money paid before the system on the same course in both files: left apart (which figure is right is not ours to guess).
 *
 * The kept file is the one with the most money, then the most payments, the most courses, a site login, a client code, the oldest. It keeps its own name, seller
 * and branch; a group whose files had different sellers is listed for the owner. The other files go through lib/clientMerge.js mergeClient, the one
 * client merge: every row naming them (payments, courses, instalments, certificates, tickets, inbox, history …) moves to the kept file, what it lacks (code,
 * e-mail, login, lead, number) comes from them, and they are closed (deleted_at, merged_into_id) — never erased, so no payment is lost. Each group is one
 * transaction, checked before it commits: no payment left on a closed file and the group's paid total unchanged on the kept one. No message goes to any client;
 * no lead's seller or branch is touched.
 *
 *   node tools/merge-duplicate-clients.cjs                              # dry run: every group, kept file and why, what moves. Read-only session.
 *   node tools/merge-duplicate-clients.cjs --apply                      # merges; every row it will touch goes to /var/backups/mahad-tools first
 *   add --with-different-numbers                                        # also the same name of four words or more on two numbers
 *   add --out=<file.json>                                               # the whole plan as JSON (the review list for the owner)
 *   node tools/merge-duplicate-clients.cjs --undo <backup.json>         # puts every merge of that run back
 *   add --owner-groups=C1+C2,C3+C4+C5                                  # only these groups, by client code, as the owner named them one person
 *                                                                       (16 Dec, the owner on the review list: «ادمجه»). Two site logins still stop a group.
 *   add --keep-first                                                   # with --owner-groups only: the first code of each group is the file kept
 *                                                                       (16 Dec, the owner: merge into the file whose owner signs in to the site)
 *   add --old-money=larger                                             # with --owner-groups only: old money on a course both files hold becomes the larger
 *                                                                       of the two, as the merge button does (lib/clientMerge.js joinSharedItems; the owner,
 *                                                                       16 Dec, on سمر محمد محمود 2800 / 1300: «أسيب ٢٨٠٠ بس»). Without it such a group fails.
 */
'use strict';

const fs = require('fs');
const path = require('path');

const ON_SERVER = fs.existsSync('/var/www/mahad-api/lib');
// MAHAD_API_DIR runs the tool with another copy of the code (the server: this branch's clientMerge, whose merge joins a course both files hold instead of leaving it
// behind on the closed file), with the live .env given by DOTENV_CONFIG_PATH.
const apiDir = process.env.MAHAD_API_DIR || (ON_SERVER ? '/var/www/mahad-api' : path.join(__dirname, '..'));
if (require.main === module) require('dotenv').config({ path: path.join(apiDir, '.env') });
const { PAID_SQL, clientTables, moneyOf, mergeClient, undoClient, joinSharedItems, joinedItemsBack, realNumber, samePerson } = require(path.join(apiDir, 'lib', 'clientMerge.js'));
const { TEST_NAME, sameName, arabicWords, latinWords } = require(path.join(apiDir, 'tools', 'merge-same-person-3dec.cjs'));
const { toIdentity } = require(path.join(apiDir, 'lib', 'phoneNumber.js'));

const ACTOR = 'أداة دمج العملاء المكررين (10 ديسمبر)';
const ARABIC = /[؀-ۿ]/;
// One number by every spelling: the identity, with a Saudi 9665… taken as the 5… it is also written as.
const phoneKey = phone => {
  if (!realNumber(phone)) return '';
  let id = toIdentity(phone);
  if (/^9665\d{8}$/.test(id)) id = id.slice(3);
  return /^\d{9,15}$/.test(id) ? id : '';
};
const mailKey = value => {
  const m = String(value || '').trim().toLowerCase().replace(/@(gamil|gmil|gmial|gamail)\.com$/, '@gmail.com').replace(/\.(con|coma|coms)$/, '.com');
  return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(m) && !/@(mahad\.com|mahadnafsy\.com|mahadnfsy\.com|lead\.local|email\.com|mahad\.local|mahad\.test)$/.test(m) ? m : '';
};
const nationalKey = value => { const d = String(value || '').replace(/\D/g, ''); return d.length === 14 && !/^(\d)\1+$/.test(d) ? d : ''; };
const nameWords = name => (ARABIC.test(String(name || '')) ? arabicWords(name) : latinWords(name));
const nameKey = name => { const words = nameWords(name); return words.length >= 2 ? `${ARABIC.test(String(name)) ? 'ar' : 'la'}:${words.join(' ')}` : ''; };

/** The live files of the tenant, each with its keys and what it holds. */
async function loadClients(db, tenantId) {
  const [rows] = await db.query(
    `SELECT s.id, s.client_code AS code, s.name, s.phone, s.phone2, s.email, s.national_id, s.firebase_uid, s.lead_id, s.branch, s.assigned_sales_id, s.assigned_sales_name,
            s.phone_shared_with, s.phone_slot, s.created_at, ${PAID_SQL} AS paid,
            (SELECT COUNT(*) FROM payments p WHERE p.subscriber_id = s.id AND p.deleted_at IS NULL) AS pays,
            (SELECT COUNT(*) FROM enrollments e WHERE e.subscriber_id = s.id) AS courses,
            (s.firebase_uid IS NOT NULL AND s.firebase_uid <> '' AND EXISTS (SELECT 1 FROM users u WHERE u.id = s.firebase_uid AND u.tenant_id = s.tenant_id)) AS login
       FROM subscribers s WHERE s.tenant_id = ? AND s.deleted_at IS NULL`, [tenantId]);
  const [prior] = await db.query('SELECT subscriber_id AS id, item_key AS item FROM client_item_money WHERE tenant_id = ? AND prior_paid > 0', [tenantId]);
  const priorItems = new Map();
  for (const row of prior) { if (!priorItems.has(row.id)) priorItems.set(row.id, new Set()); priorItems.get(row.id).add(row.item); }
  return rows.map(row => ({
    ...row, paid: Math.round(Number(row.paid) || 0), pays: Number(row.pays) || 0, courses: Number(row.courses) || 0, login: Boolean(Number(row.login)),
    phones: new Set([phoneKey(row.phone), phoneKey(row.phone2)].filter(Boolean)), mail: mailKey(row.email), national: nationalKey(row.national_id),
    lead: row.lead_id ? String(row.lead_id) : '', words: nameWords(row.name), prior: priorItems.get(row.id) || new Set(),
  }));
}

/** What two files share of their own: ['نفس الرقم', …], empty when nothing. */
function sharedKeys(a, b) {
  const out = [];
  if ([...a.phones].some(key => b.phones.has(key))) out.push('نفس الرقم');
  if (a.mail && a.mail === b.mail) out.push('نفس الإيميل');
  if (a.national && a.national === b.national) out.push('نفس الرقم القومي');
  if (a.lead && a.lead === b.lead) out.push('نفس الليد');
  return out;
}
/** Two files carrying different numbers, e-mails or national ids of their own. */
const conflicting = (a, b) => (a.phones.size && b.phones.size && ![...a.phones].some(key => b.phones.has(key)))
  || (a.mail && b.mail && a.mail !== b.mail) || (a.national && b.national && a.national !== b.national);
/** 'same' | 'prefix' (one name is the other with more words after it) | 'first' (the first name only) | 'different' | 'test' */
function nameRelation(a, b) {
  if (TEST_NAME.test(a.name || '') || TEST_NAME.test(b.name || '')) return 'test';
  if (sameName(a.name, b.name)) return 'same';
  const [short, long] = a.words.length <= b.words.length ? [a.words, b.words] : [b.words, a.words];
  if (short.length >= 2 && short.every((word, index) => long[index] === word)) return 'prefix';
  return samePerson(a.name, b.name) ? 'first' : 'different';
}

/** Whether `b` is the person `a` is, and why: { merge: true, why } or { merge: false, why }. */
function judge(a, b, options) {
  const shared = sharedKeys(a, b);
  const relation = nameRelation(a, b);
  if (relation === 'test') return { merge: false, why: 'ملف تجربة' };
  if (shared.length) {
    if (relation === 'same' || relation === 'prefix') return { merge: true, why: shared.join(' + ') };
    if (relation === 'first') return { merge: false, why: `${shared.join(' + ')} والاسم الأول بس — يتراجع`, kind: 'review' };
    return { merge: false, why: `${shared.join(' + ')} وأسماء مختلفة (غالباً أهل)`, kind: 'family' };
  }
  if (relation !== 'same') return { merge: false, why: 'اسم قريب مش متطابق', kind: 'review' };
  const words = Math.min(a.words.length, b.words.length);
  if (words >= 3 && !conflicting(a, b)) return { merge: true, why: 'نفس الاسم بالكامل وملف منهم من غير رقم تاني' };
  if (words >= 4 && options.differentNumbers) return { merge: true, why: 'نفس الاسم الرباعي برقمين مختلفين (--with-different-numbers)' };
  return { merge: false, why: words >= 4 ? 'نفس الاسم الرباعي برقمين مختلفين' : 'نفس الاسم بس (اسم قصير أو رقمين مختلفين)', kind: 'review' };
}

const rank = (a, b) => b.paid - a.paid || b.pays - a.pays || b.courses - a.courses || Number(b.login) - Number(a.login)
  || Number(Boolean(b.code)) - Number(Boolean(a.code)) || new Date(a.created_at) - new Date(b.created_at) || String(a.id).localeCompare(String(b.id));

/** Groups of files linked by a key of their own or by the same whole name (a name on more than four live files is a common name, not one person). */
function groupClients(clients) {
  const parent = new Map(clients.map(client => [client.id, client.id]));
  const find = id => { while (parent.get(id) !== id) { parent.set(id, parent.get(parent.get(id))); id = parent.get(id); } return id; };
  const buckets = new Map();
  const add = (key, client) => { if (!key) return; if (!buckets.has(key)) buckets.set(key, []); buckets.get(key).push(client.id); };
  for (const client of clients) {
    for (const key of client.phones) add(`p:${key}`, client);
    add(client.mail && `m:${client.mail}`, client);
    add(client.national && `n:${client.national}`, client);
    add(client.lead && `l:${client.lead}`, client);
    if (!TEST_NAME.test(client.name || '')) add(nameKey(client.name) && `w:${nameKey(client.name)}`, client);
  }
  for (const [key, ids] of buckets) {
    if (ids.length < 2 || (key.startsWith('w:') && ids.length > 4)) continue;
    for (const id of ids.slice(1)) { const x = find(ids[0]); const y = find(id); if (x !== y) parent.set(y, x); }
  }
  const byId = new Map(clients.map(client => [client.id, client]));
  const groups = new Map();
  for (const client of clients) { const root = find(client.id); if (!groups.has(root)) groups.set(root, []); groups.get(root).push(byId.get(client.id)); }
  return [...groups.values()].filter(group => group.length > 1);
}

const person = client => ({
  id: client.id, code: client.code, name: client.name, branch: client.branch, phone: client.phone, seller: client.assigned_sales_name || null,
  paid: client.paid, payments: client.pays, courses: client.courses, login: client.login, lead: client.lead_id || null,
});

/** One group: { keep, merge: [{ id, why }], apart: [{ id, why, kind }], skipped?, notes: [], people }. */
function planGroup(group, options) {
  const ranked = [...group].sort(rank);
  const keep = ranked[0];
  const accepted = [keep]; const merge = []; let pending = ranked.slice(1);
  // A file joins when it is plainly the person of a file already in (A and B on one number, B and C on one name).
  for (let moved = true; moved && pending.length;) {
    moved = false;
    for (const client of [...pending]) {
      const verdict = accepted.map(other => judge(other, client, options)).find(entry => entry.merge);
      if (!verdict) continue;
      accepted.push(client); merge.push({ id: client.id, why: verdict.why }); pending = pending.filter(entry => entry !== client); moved = true;
    }
  }
  const apart = pending.map(client => { const verdict = judge(keep, client, options); return { id: client.id, why: verdict.why, kind: verdict.kind || 'review' }; });
  const out = { keep: keep.id, merge, apart, notes: [], people: ranked.map(person) };
  if (!merge.length) return { ...out, skipped: apart[0]?.why || 'مفيش دليل', kind: apart.some(entry => entry.kind === 'family') ? 'family' : 'review' };
  const files = accepted;
  if (files.some(client => client.phone_shared_with || Number(client.phone_slot) > 0)) return { ...out, skipped: 'رقم متشارك بقصد بين شخصين', kind: 'shared' };
  if (files.filter(client => client.login).length > 1) return { ...out, skipped: 'الملفين ليهم دخول على الموقع', kind: 'logins' };
  if (keep.branch === 'TAGAMOA') return { ...out, skipped: 'الملف اللي هيتساب في التجمع — الفرع واقف', kind: 'tagamoa' };
  const branches = [...new Set(files.map(client => client.branch || ''))];
  // Two online markets (مصر / السعودية / برة) are one tab but two currencies; الدقي and the online are two tabs. Either is the owner's to say.
  if (branches.length > 1) {
    const online = branches.every(branch => branch.startsWith('ONLINE_'));
    return { ...out, skipped: `${online ? 'سوقين مختلفين في الأونلاين' : 'فرعين مختلفين'} (${branches.join(' / ')})`, kind: online ? 'markets' : 'branches' };
  }
  const items = new Map();
  for (const client of files) for (const item of client.prior) items.set(item, (items.get(item) || 0) + 1);
  if ([...items.values()].some(count => count > 1)) return { ...out, skipped: 'فلوس قبل السيستم على نفس الكورس في الملفين', kind: 'prior' };
  const sellers = new Set(files.map(client => client.assigned_sales_id || client.assigned_sales_name).filter(Boolean));
  if (sellers.size > 1) out.notes.push(`بياعين مختلفين: ${[...new Set(files.map(client => client.assigned_sales_name).filter(Boolean))].join(' / ')} — الملف اللي اتساب فاضل على بياعه`);
  const leads = new Set(files.map(client => client.lead).filter(Boolean));
  if (leads.size > 1) out.notes.push(`${leads.size} ليدز مختلفين — بيتدمجوا من شاشة المكرر في الليدز`);
  if (files.filter(client => client.pays > 0).length > 1) out.notes.push('مدفوعات على أكتر من ملف — كلها هتتنقل للملف اللي هيتساب');
  return out;
}

const OWNER_SAID = 'المالك قال إنهم نفس الشخص (16 ديسمبر)';

/** "C1+C2,C3+C4" → [['C1','C2'], ['C3','C4']]. */
const parseOwnerGroups = value => String(value || '').split(',').map(group => group.split('+').map(code => code.trim()).filter(Boolean)).filter(group => group.length);

/**
 * The groups the owner named one person, by client code: every file of a group merges into the kept one (the same ranking), whatever kind the review list gave it.
 * A code not found among the live files, a file in two groups, or two files with a site login stop that group (kept apart, with why).
 */
function ownerPlans(clients, groups, options = {}) {
  const byCode = new Map(clients.filter(client => client.code).map(client => [String(client.code), client]));
  const seen = new Set();
  return groups.map(codes => {
    const files = codes.map(code => byCode.get(code));
    const missing = codes.filter((code, index) => !files[index]);
    // --keep-first: the first code of each group is the file kept (the owner, 16 Dec: the file whose owner signs in stays), else the ranking.
    const ranked = options.keepFirst && files[0] ? [files[0], ...files.slice(1).filter(Boolean).sort(rank)] : files.filter(Boolean).sort(rank);
    const keep = ranked[0];
    const out = { keep: keep ? keep.id : null, merge: [], apart: [], notes: [], people: ranked.map(person), codes };
    if (missing.length) return { ...out, skipped: `كود مش موجود أو الملف مقفول: ${missing.join(' ')}`, kind: 'missing' };
    if (new Set(codes).size !== codes.length || codes.some(code => seen.has(code))) return { ...out, skipped: 'نفس الكود في أكتر من مجموعة', kind: 'twice' };
    codes.forEach(code => seen.add(code));
    if (ranked.length < 2) return { ...out, skipped: 'ملف واحد بس', kind: 'one' };
    if (ranked.filter(client => client.login).length > 1) return { ...out, skipped: 'الملفين ليهم دخول على الموقع', kind: 'logins' };
    out.merge = ranked.slice(1).map(client => ({ id: client.id, why: OWNER_SAID }));
    const branches = [...new Set(ranked.map(client => client.branch || ''))];
    if (branches.length > 1) out.notes.push(`فروع مختلفة (${branches.join(' / ')}) — الملف اللي اتساب فاضل على فرعه ${keep.branch}`);
    if (ranked.filter(client => client.pays > 0).length > 1) out.notes.push('مدفوعات على أكتر من ملف — كلها هتتنقل للملف اللي هيتساب');
    return out;
  });
}

async function plan(db, tenantId, options = {}) {
  const clients = await loadClients(db, tenantId);
  if (options.ownerGroups && options.ownerGroups.length) return { live: clients.length, plans: ownerPlans(clients, options.ownerGroups, options) };
  const plans = groupClients(clients).map(group => planGroup(group, options));
  return { live: clients.length, plans };
}

function summary(result) {
  const merges = result.plans.filter(entry => !entry.skipped);
  const skipped = {};
  for (const entry of result.plans.filter(item => item.skipped)) skipped[entry.kind] = (skipped[entry.kind] || 0) + 1;
  const why = {};
  for (const entry of merges) for (const item of entry.merge) why[item.why] = (why[item.why] || 0) + 1;
  return {
    live: result.live, groups: result.plans.length, filesInGroups: result.plans.reduce((sum, entry) => sum + entry.people.length, 0),
    mergeGroups: merges.length, filesClosed: merges.reduce((sum, entry) => sum + entry.merge.length, 0), why, skipped,
    paymentsOnTwo: result.plans.filter(entry => entry.people.filter(item => item.payments > 0).length > 1).length,
    sellerDiffers: merges.filter(entry => entry.notes.some(note => note.startsWith('بياعين'))).length,
  };
}

/** Every row a merge of these groups will touch, read before anything is written. */
async function rowsToTouch(db, tenantId, merges, tables) {
  const keepIds = merges.map(entry => entry.keep);
  const goneIds = merges.flatMap(entry => entry.merge.map(item => item.id));
  const out = { subscribers: [], related: {} };
  for (let i = 0; i < keepIds.length + goneIds.length; i += 500) {
    const ids = [...keepIds, ...goneIds].slice(i, i + 500);
    const [rows] = await db.query('SELECT * FROM subscribers WHERE tenant_id = ? AND id IN (?)', [tenantId, ids]);
    out.subscribers.push(...rows);
  }
  for (const spec of tables) {
    for (let i = 0; i < goneIds.length; i += 500) {
      const ids = goneIds.slice(i, i + 500);
      const [rows] = await db.query(`SELECT * FROM ${spec.table} WHERE ${spec.column} IN (?)${spec.tenant ? ' AND tenant_id = ?' : ''}`, [ids, ...(spec.tenant ? [tenantId] : [])]);
      if (rows.length) (out.related[`${spec.table}.${spec.column}`] ||= []).push(...rows);
    }
  }
  return out;
}

/** Merges one group in one transaction; returns the undo entries. Throws (and rolls back) when the money would not add up. */
async function mergeGroup(pool, { tenantId, entry, tables, actor = ACTOR, largerOldMoney = false }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const ids = [entry.keep, ...entry.merge.map(item => item.id)];
    const [live] = await conn.query('SELECT id FROM subscribers WHERE tenant_id = ? AND id IN (?) AND deleted_at IS NULL ORDER BY id FOR UPDATE', [tenantId, [...ids].sort()]);
    if (live.length !== ids.length) throw new Error('a file of the group changed since the plan (closed or gone)');
    const before = await moneyOf(conn, tenantId, ids);
    const undo = [];
    let drop = 0;
    for (const item of entry.merge) {
      // Old money on a course both files hold: the larger figure, only where the owner said so (--old-money=larger); else the check below stops the group.
      const items = largerOldMoney ? await joinSharedItems(conn, { tenantId, keepId: entry.keep, mergeId: item.id }) : null;
      const back = await mergeClient(conn, { tenantId, keepId: entry.keep, mergeId: item.id, tables, actor, reason: item.why });
      if (items && items.keep.length) { back.items = { keep: items.keep, gone: items.gone }; drop += items.drop; }
      undo.push(back);
    }
    const gone = entry.merge.map(item => item.id);
    const left = await moneyOf(conn, tenantId, gone);
    const after = await moneyOf(conn, tenantId, [entry.keep]);
    if (left.n || left.prior || after.n !== before.n || after.total !== before.total || after.prior !== before.prior - drop) {
      throw new Error(`money would not add up (payments ${before.n}/${before.total / 100} → kept ${after.n}/${after.total / 100}, left ${left.n}; old money ${before.prior / 100} → ${after.prior / 100})`);
    }
    await conn.commit();
    return undo;
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally { conn.release(); }
}

/**
 * The whole run: plan, write the backup of every row to be touched, merge group by group. Returns { file, merged, failed }.
 * `backupDir` is where the backup goes (the server: /var/backups/mahad-tools — outside the release folder a deploy wipes).
 */
async function applyMerges(pool, { tenantId, options = {}, backupDir, actor = ACTOR, log = () => {} }) {
  const db = await pool.getConnection();
  let result; let tables; let touched;
  try {
    result = await plan(db, tenantId, options);
    tables = await clientTables(db);
    touched = await rowsToTouch(db, tenantId, result.plans.filter(entry => !entry.skipped), tables);
  } finally { db.release(); }
  const merges = result.plans.filter(entry => !entry.skipped);
  fs.mkdirSync(backupDir, { recursive: true });
  const file = path.join(backupDir, `merge-duplicate-clients-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  const backup = { at: new Date().toISOString(), tenantId, options, summary: summary(result), before: touched, plan: merges, clients: [], failed: [] };
  const save = () => fs.writeFileSync(file, JSON.stringify(backup));
  save();
  for (const entry of merges) {
    try {
      backup.clients.push(...await mergeGroup(pool, { tenantId, entry, tables, actor, largerOldMoney: Boolean(options.largerOldMoney && options.ownerGroups && options.ownerGroups.length) }));
    } catch (error) {
      backup.failed.push({ keep: entry.keep, merge: entry.merge, error: error.message });
      log(`  group of ${entry.keep} failed, left as it was: ${error.message}`);
    }
    save();
  }
  return { file, merged: merges.length - backup.failed.length, closed: backup.clients.length, failed: backup.failed };
}

/** Puts every merge of a backup back, the last first, in one transaction. */
async function undoMerges(pool, tenantId, backup) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    for (const entry of [...(backup.clients || [])].reverse()) {
      await undoClient(conn, tenantId, entry);
      if (entry.items) await joinedItemsBack(conn, tenantId, entry.items);
    }
    await conn.commit();
  } catch (error) { await conn.rollback().catch(() => {}); throw error; } finally { conn.release(); }
  return (backup.clients || []).length;
}

module.exports = { loadClients, groupClients, planGroup, ownerPlans, parseOwnerGroups, judge, nameRelation, phoneKey, plan, summary, rowsToTouch, mergeGroup, applyMerges, undoMerges };

if (require.main === module) {
  const arg = name => (process.argv.find(value => value.startsWith(`${name}=`)) || '').slice(name.length + 1);
  const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
  const options = { differentNumbers: process.argv.includes('--with-different-numbers'), ownerGroups: parseOwnerGroups(arg('--owner-groups')), largerOldMoney: arg('--old-money') === 'larger', keepFirst: process.argv.includes('--keep-first') };
  (async () => {
    const { pool } = require(path.join(apiDir, 'lib', 'db.js'));
    try {
      const undoAt = process.argv.indexOf('--undo');
      if (undoAt > -1) {
        const count = await undoMerges(pool, TENANT, JSON.parse(fs.readFileSync(process.argv[undoAt + 1], 'utf8')));
        console.log(`put back: ${count} merged files.`);
        return;
      }
      if (!process.argv.includes('--apply')) {
        const db = await pool.getConnection();
        try {
          await db.query('SET SESSION TRANSACTION READ ONLY');
          const result = await plan(db, TENANT, options);
          const label = id => { const p = result.plans.flatMap(entry => entry.people).find(item => item.id === id); return p ? `${p.code || p.id} ${p.name} [${p.branch}] دفع ${p.paid} (${p.payments} دفعة، ${p.courses} كورس${p.login ? '، دخول' : ''})` : id; };
          for (const entry of result.plans) {
            if (entry.skipped) { console.log(`SKIP  (${entry.kind}) ${entry.skipped} :: ${entry.people.map(item => label(item.id)).join('  |  ')}`); continue; }
            console.log(`MERGE keep ${label(entry.keep)}`);
            for (const item of entry.merge) console.log(`        ← ${label(item.id)} — ${item.why}`);
            for (const item of entry.apart) console.log(`        apart ${label(item.id)} — ${item.why}`);
            for (const note of entry.notes) console.log(`        ! ${note}`);
          }
          console.log('\n== summary'); console.log(JSON.stringify(summary(result), null, 1));
          const out = arg('--out');
          if (out) { fs.writeFileSync(out, JSON.stringify(result, null, 1)); console.log(`plan written to ${out}`); }
          console.log('\ndry run — nothing written. Re-run with --apply.');
        } finally { db.release(); }
        return;
      }
      const backupDir = ON_SERVER ? '/var/backups/mahad-tools' : path.join(process.cwd(), 'backups');
      const done = await applyMerges(pool, { tenantId: TENANT, options, backupDir, log: console.log });
      console.log(`done: ${done.merged} groups merged (${done.closed} files closed into their kept file), ${done.failed.length} failed and left as they were.`);
      console.log(`backup: ${done.file}\nundo:   node tools/merge-duplicate-clients.cjs --undo ${done.file}`);
    } finally { await pool.end(); }
  })().catch(error => { console.error(error.message); process.exit(1); });
}
