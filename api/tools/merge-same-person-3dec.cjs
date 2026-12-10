/**
 * One person in two client files or two lead cards, found by the name and proven by the number, the e-mail or the courses (3 Dec 2026). Owner-run, report first.
 *
 * The owner, 3 Dec 2026: «لو الاسم متطابق 99% ادمجهم ولو الاسم بالعربي هو بالانجلزي زي ناهد بردو ادمجهم ,,, والعملاء برقم وهمي امسحهم تماما ,,, و38 عميل محتملين بردو لو
 * مكرر امسحهم او ادمجهم … اي عميل مش متطابق 99% متدمجوش احنا نراجعه … في اسماء كتير متشابه … وهما مش نفس العميل … تشوف هل نفس الكورسات نفس الرقم التليفون فتاكد قبل الدمج».
 *
 *   same name   the whole name, letter for letter once spelling is folded (ة/ه، ى/ي، أ/ا، «عبد ال»), or the Arabic name said as the English one is written (ناهد علي انور
 *               = Nahed ali anwer: the consonants of every word, in order). A name one word longer or one letter apart is not the same name: it goes to the review list.
 *   proof       the same number (last nine digits, either number of either file), the same e-mail (gamil/.con folded), or — for a name of three words or more — the very
 *               same courses. The same name with none of these is two people until a person says otherwise: the review list.
 *   clients     merged by tools/merge-duplicates-3dec.cjs mergeClient: the file that paid more keeps everything.
 *   made-up     a client whose only number is made up (333333333) and who has no payment, no course and no money from before the system is deleted for good, with
 *               their site login; one with any of those is listed, not touched.
 *   leads       live cards on one number with the same name are merged by the system's merge (lib/leadMerge.js, undone from «سجل الدمج»): the card of a client first,
 *               then a visible one, one with a seller, the oldest. A card holding a Messenger/Instagram id is left until the build that follows merged cards is live.
 *
 *   node tools/merge-same-person-3dec.cjs [--sheet similar.json] [--out review.json]      # report; writes nothing
 *   node tools/merge-same-person-3dec.cjs --apply [--with-social]                           # do it; a JSON backup beside where it is run
 *   node tools/merge-same-person-3dec.cjs --undo <backup.json>                              # clients back, deleted made-up files back; leads: «سجل الدمج»
 */
'use strict';

// Before anything opens the database (lib/englishNameAuto → lib/db).
if (require.main === module) require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const { PAID_SQL, fold, clientTables, mergeClient, undoClient, realNumber } = require('./merge-duplicates-3dec.cjs');
const { transliterateArabicName } = require('../lib/englishNameAuto');

const ARABIC = /[؀-ۿ]/;
const TEST_NAME = /\b(qa|test)\b|تجريبي|اختبار|كلود|@|^زائر/i;
const last9 = value => String(value || '').replace(/\D/g, '').slice(-9);
const arabicWords = name => fold(name).replace(/عبد\s+ال/g, 'عبدال').replace(/[^؀-ۿ\s]/g, '').split(' ').filter(Boolean);
const skeleton = word => word.toLowerCase().replace(/[^a-z]/g, '').replace(/^(el|al)(?=[^aeiou])/, '').replace(/(.)\1+/g, '$1').replace(/[aeiouyw]/g, '').replace(/(.)\1+/g, '$1');
const latinWords = name => {
  const latin = ARABIC.test(String(name || '')) ? transliterateArabicName(name) : String(name || '');
  return latin.split(/[^A-Za-z]+/).map(skeleton).filter(Boolean);
};
/** The same name: Arabic to Arabic letter for letter (folded), else said the same in Latin letters; two words at least. */
function sameName(a, b) {
  if (!a || !b || TEST_NAME.test(a) || TEST_NAME.test(b)) return false;
  const bothArabic = ARABIC.test(a) && ARABIC.test(b);
  if (bothArabic) { const x = arabicWords(a); const y = arabicWords(b); return x.length >= 2 && x.join(' ') === y.join(' '); }
  const x = latinWords(a); const y = latinWords(b);
  return x.length >= 2 && x.length === y.length && x.every((word, index) => word && word === y[index]);
}
const mail = value => String(value || '').trim().toLowerCase().replace(/@(gamil|gmil|gmial|gamail)\.com$/, '@gmail.com').replace(/\.(con|coma|coms)$/, '.com');
const realMail = value => { const m = mail(value); return /^[^@\s]+@[^@\s]+\.[a-z]{2,}$/.test(m) && !/@(mahad\.com|mahadnafsy\.com|mahadnfsy\.com|lead\.local|email\.com|mahad\.local|mahad\.test)$/.test(m) ? m : ''; };
const fake = phone => { const d = String(phone || '').replace(/\D/g, ''); return Boolean(d) && !realNumber(d); };

async function loadClients(db, tenantId) {
  const [rows] = await db.query(
    `SELECT s.id, s.client_code AS code, s.name, s.name_en, s.phone, s.phone2, s.email, s.branch, s.created_at, s.firebase_uid, ${PAID_SQL} AS paid
       FROM subscribers s WHERE s.tenant_id = ? AND s.deleted_at IS NULL`, [tenantId]);
  const [courses] = await db.query(
    `SELECT subscriber_id AS id, COALESCE(course_id, CONCAT('bundle:', bundle_id)) AS item FROM enrollments WHERE tenant_id = ? AND (course_id IS NOT NULL OR bundle_id IS NOT NULL)
     UNION SELECT subscriber_id, item_key FROM client_item_money WHERE tenant_id = ?`, [tenantId, tenantId]);
  const items = new Map();
  for (const row of courses) { if (!items.has(row.id)) items.set(row.id, new Set()); items.get(row.id).add(String(row.item).replace(/^c-/, '')); }
  return rows.map(row => ({ ...row, paid: Math.round(Number(row.paid) || 0), items: items.get(row.id) || new Set(),
    numbers: new Set([row.phone, row.phone2].filter(value => value && realNumber(value)).map(last9)), mail: realMail(row.email) }));
}

/** Why two files are one person, or '' when nothing proves it. */
function proof(a, b) {
  if ([...a.numbers].some(number => b.numbers.has(number))) return 'نفس الرقم';
  if (a.mail && a.mail === b.mail) return 'نفس الإيميل';
  const words = Math.max(arabicWords(a.name).length, latinWords(a.name).length);
  if (words >= 3 && a.items.size && a.items.size === b.items.size && [...a.items].every(item => b.items.has(item))) return 'نفس الكورسات';
  return '';
}

/** { merges: [{ keep, merge: [..], why }], review: [[client, client, why]] } over every live client. */
function planSameName(clients) {
  const buckets = new Map();
  const add = (key, client) => { if (!key) return; if (!buckets.has(key)) buckets.set(key, []); buckets.get(key).push(client); };
  for (const client of clients) {
    if (TEST_NAME.test(client.name || '')) continue;
    const ar = ARABIC.test(client.name || '') ? arabicWords(client.name) : [];
    if (ar.length >= 2) add(`ar:${ar.join(' ')}`, client);
    const la = latinWords(client.name);
    if (la.length >= 2) add(`la:${la.join(' ')}`, client);
  }
  const parent = new Map(); const why = new Map();
  const find = id => { while (parent.get(id) && parent.get(id) !== id) id = parent.get(id); return id; };
  const review = new Map();
  for (const list of buckets.values()) {
    if (list.length < 2 || list.length > 8) continue; // eight files of one name is a common name, never one person
    for (let i = 0; i < list.length; i += 1) for (let j = i + 1; j < list.length; j += 1) {
      const [a, b] = [list[i], list[j]];
      if (a.id === b.id) continue;
      const pair = [a.id, b.id].sort().join('|');
      // The bucket is only where to look (its Latin key drops vowels: روان and رنا share it); the pair itself must be the same name — or the review list.
      // The files' own names only: an English name typed on a file is too often someone else's (ايمان السيد محمد carried «Mona …»).
      if (!sameName(a.name, b.name)) { if (!review.has(pair)) review.set(pair, [a, b, 'اسم قريب مش متطابق']); continue; }
      const found = proof(a, b);
      // The same courses prove one person only where the name is theirs alone: three files of «محمد احمد محمد» on the same diploma are three people.
      const reason = found === 'نفس الكورسات' && list.length > 2 ? '' : found;
      if (!reason) { if (!review.has(pair)) review.set(pair, [a, b, 'نفس الاسم ومفيش رقم ولا إيميل ولا كورسات مشتركة']); continue; }
      review.delete(pair);
      for (const id of [a.id, b.id]) if (!parent.has(id)) parent.set(id, id);
      parent.set(find(a.id), find(b.id)); why.set(pair, reason);
    }
  }
  const byId = new Map(clients.map(client => [client.id, client]));
  const groups = new Map();
  for (const id of parent.keys()) { const root = find(id); if (!groups.has(root)) groups.set(root, []); groups.get(root).push(byId.get(id)); }
  const merges = [...groups.values()].map(list => {
    const keep = [...list].sort((a, b) => b.paid - a.paid || Number(Boolean(b.firebase_uid)) - Number(Boolean(a.firebase_uid)) || new Date(a.created_at) - new Date(b.created_at))[0];
    const reasons = [...new Set([...why.entries()].filter(([pair]) => list.some(client => pair.includes(client.id))).map(([, reason]) => reason))];
    return { keep, merge: list.filter(client => client.id !== keep.id), why: reasons.join(' + ') };
  });
  const merged = new Set(merges.flatMap(entry => [entry.keep.id, ...entry.merge.map(client => client.id)]));
  return { merges, review: [...review.values()].filter(([a, b]) => !(merged.has(a.id) && merged.has(b.id) && find(a.id) === find(b.id))), merged };
}

/** Clients whose only number is made up: [{ client, empty }] — empty = no payment, course or old money, so it may go. */
async function planMadeUp(db, tenantId, clients) {
  const list = clients.filter(client => (client.phone && fake(client.phone)) && !client.numbers.size);
  const out = [];
  for (const client of list) {
    const [[{ pays }]] = await db.query('SELECT COUNT(*) AS pays FROM payments WHERE subscriber_id = ?', [client.id]);
    out.push({ client, empty: !Number(pays) && !client.paid && !client.items.size });
  }
  return out;
}

/** Lead cards on one number with the same name: [{ target, sources, social }]. */
async function planLeads(db, tenantId) {
  const key = "RIGHT(REGEXP_REPLACE(COALESCE(phone, ''), '[^0-9]', ''), 9)";
  const [rows] = await db.query(
    `SELECT l.id, l.name, l.hidden, l.assigned_sales_id, l.created_at, l.messenger_psid, l.instagram_id, ${key} AS number,
            (SELECT s.id FROM subscribers s WHERE s.tenant_id = l.tenant_id AND s.lead_id = l.id AND s.deleted_at IS NULL LIMIT 1) AS client
       FROM leads l WHERE l.tenant_id = ? AND l.deleted_at IS NULL AND l.merged_into_lead_id IS NULL AND LENGTH(${key}) = 9
        AND ${key} IN (SELECT n FROM (SELECT ${key} AS n FROM leads WHERE tenant_id = ? AND deleted_at IS NULL AND merged_into_lead_id IS NULL GROUP BY n HAVING COUNT(*) > 1) d)`,
    [tenantId, tenantId]);
  const byNumber = new Map();
  for (const row of rows) { if (!byNumber.has(row.number)) byNumber.set(row.number, []); byNumber.get(row.number).push(row); }
  const plans = [];
  for (const [number, list] of byNumber) {
    if (!realNumber(number)) { plans.push({ number, skipped: 'رقم وهمي', list }); continue; }
    const ranked = [...list].sort((a, b) => Number(Boolean(b.client)) - Number(Boolean(a.client)) || Number(a.hidden) - Number(b.hidden)
      || Number(Boolean(b.assigned_sales_id)) - Number(Boolean(a.assigned_sales_id)) || new Date(a.created_at) - new Date(b.created_at));
    const target = ranked[0];
    const same = ranked.slice(1).filter(row => !row.client && (sameName(target.name, row.name) || fold(target.name) === fold(row.name)));
    if (!same.length) { plans.push({ number, skipped: 'أسماء مختلفة أو كل كارت لعميل', list }); continue; }
    plans.push({ number, target, sources: same, social: same.some(row => row.messenger_psid || row.instagram_id) });
  }
  return plans;
}

module.exports = { TEST_NAME, sameName, proof, planSameName, planLeads, latinWords, arabicWords };

if (require.main === module) {
  const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
  const apply = process.argv.includes('--apply');
  const withSocial = process.argv.includes('--with-social');
  const arg = name => { const at = process.argv.indexOf(name); return at > -1 ? process.argv[at + 1] : null; };
  const actor = 'أداة دمج نفس الشخص (3 ديسمبر)';
  (async () => {
    const { pool } = require('../lib/db');
    try {
      if (arg('--undo')) {
        const backup = JSON.parse(fs.readFileSync(arg('--undo'), 'utf8'));
        const conn = await pool.getConnection();
        try {
          await conn.beginTransaction();
          for (const entry of [...(backup.clients || [])].reverse()) await undoClient(conn, TENANT, entry);
          for (const gone of backup.deleted || []) {
            for (const [table, rows] of [['subscribers', [gone.client]], ['users', gone.users]]) {
              for (const row of rows) { const columns = Object.keys(row).filter(column => !['phone_digits', 'client_status_shown'].includes(column)); await conn.query(`INSERT IGNORE INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, columns.map(column => (typeof row[column] === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(row[column]) ? new Date(row[column]) : row[column]))); }
            }
          }
          await conn.commit();
        } catch (error) { await conn.rollback(); throw error; } finally { conn.release(); }
        console.log(`put back: ${backup.clients?.length || 0} client merges, ${backup.deleted?.length || 0} deleted files. The leads: «سجل الدمج» → فك الدمج.`);
        return;
      }
      const clients = await loadClients(pool, TENANT);
      const { merges, review } = planSameName(clients);
      const madeUp = await planMadeUp(pool, TENANT, clients);
      const leads = await planLeads(pool, TENANT);
      const show = client => `${client.code || '—'} ${client.name} [${client.branch}] ${client.phone || ''} دفع ${client.paid}`;
      console.log(`== client files of one person: ${merges.length} groups, ${merges.reduce((n, entry) => n + entry.merge.length, 0)} files to merge`);
      for (const entry of merges) console.log(`  MERGE (${entry.why}) keep ${show(entry.keep)}  ←  ${entry.merge.map(show).join('  |  ')}`);
      console.log(`== made-up numbers: ${madeUp.length} (${madeUp.filter(entry => entry.empty).length} empty, to delete)`);
      for (const entry of madeUp) console.log(`  ${entry.empty ? 'DELETE' : 'KEEP  '} ${show(entry.client)} كورسات ${entry.client.items.size}`);
      const leadMerges = leads.filter(entry => entry.target);
      console.log(`== lead cards on one number: ${leads.length} groups, ${leadMerges.length} to merge (${leadMerges.filter(entry => entry.social).length} hold a Messenger id), ${leads.length - leadMerges.length} left`);
      for (const entry of leadMerges) console.log(`  LEAD ${entry.number}: ${entry.target.name}${entry.target.client ? ' (عميل)' : ''} ← ${entry.sources.map(row => row.name).join(' | ')}${entry.social ? ' [ماسنجر]' : ''}`);
      console.log(`== same name, nothing proves one person (for the owner): ${review.length} pairs`);
      if (arg('--out')) fs.writeFileSync(arg('--out'), JSON.stringify({ review: review.map(([a, b, why]) => [a, b, why].map(x => (x && x.items ? { ...x, items: [...x.items], numbers: [...x.numbers] } : x))), merges: merges.map(entry => ({ why: entry.why, keep: entry.keep.code, merge: entry.merge.map(client => client.code) })) }));
      if (!apply) { console.log('\nreport only — nothing was written. Add --apply to do it.'); return; }

      const file = path.join(process.cwd(), `merge-same-person-backup-${Date.now()}.json`);
      const backup = { at: new Date().toISOString(), clients: [], deleted: [], leads: [] };
      const save = () => fs.writeFileSync(file, JSON.stringify(backup));
      save();
      const tables = await clientTables(pool);
      for (const entry of merges) {
        for (const gone of entry.merge) {
          const conn = await pool.getConnection();
          try {
            await conn.beginTransaction();
            backup.clients.push(await mergeClient(conn, { tenantId: TENANT, keepId: entry.keep.id, mergeId: gone.id, tables, actor, reason: entry.why }));
            await conn.commit(); save();
          } catch (error) { await conn.rollback(); console.log(`  client ${gone.code} → ${entry.keep.code} failed: ${error.message}`); } finally { conn.release(); }
        }
      }
      for (const { client, empty } of madeUp.filter(entry => entry.empty)) {
        const conn = await pool.getConnection();
        try {
          await conn.beginTransaction();
          const [[row]] = await conn.query('SELECT * FROM subscribers WHERE tenant_id = ? AND id = ? FOR UPDATE', [TENANT, client.id]);
          const [users] = await conn.query("SELECT * FROM users WHERE tenant_id = ? AND id = ? AND LOWER(COALESCE(role, 'user')) IN ('user', 'client')", [TENANT, row.firebase_uid || '']);
          backup.deleted.push({ client: row, users, empty });
          if (users.length) await conn.query('DELETE FROM users WHERE tenant_id = ? AND id = ?', [TENANT, users[0].id]);
          await conn.query('DELETE FROM subscribers WHERE tenant_id = ? AND id = ?', [TENANT, client.id]);
          await conn.commit(); save();
        } catch (error) { await conn.rollback(); console.log(`  delete ${client.code} failed: ${error.message}`); } finally { conn.release(); }
      }
      const { mergeLeads } = require('../lib/leadMerge');
      for (const entry of leadMerges) {
        if (entry.social && !withSocial) { console.log(`  lead ${entry.number} left: Messenger card, after the next build`); continue; }
        try { await mergeLeads({ tenantId: TENANT, targetId: entry.target.id, sourceIds: entry.sources.map(row => row.id), actor }); backup.leads.push({ target: entry.target.id, sources: entry.sources.map(row => row.id) }); save(); } catch (error) { console.log(`  lead ${entry.number} failed: ${error.message}`); }
      }
      console.log(`done: ${backup.clients.length} client files merged, ${backup.deleted.length} made-up files deleted, ${backup.leads.length} lead groups merged. backup: ${file}   (undo: node tools/merge-same-person-3dec.cjs --undo ${file})`);
    } finally { await pool.end(); }
  })().catch(error => { console.error(error.message); process.exit(1); });
}
