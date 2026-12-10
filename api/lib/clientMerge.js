'use strict';

/**
 * The one client merge: two files of one person become one. The «دمج» button of «قاعدة العملاء» (routes/misc/clientMerge.js) and the owner-run tools
 * (tools/merge-duplicates-3dec.cjs, tools/merge-same-person-3dec.cjs, tools/merge-duplicate-clients.cjs) all merge through mergeClient here.
 *
 * The owner, 10 Dec 2026: «محتاج يبقي زر اسمه دمج انا اعرف ادمج حساب علي حساب تاني في قاعده العملاء».
 *
 *   mergeClient       inside the caller's transaction: every row naming the other file (payments, courses, instalments, certificates, tickets, inbox,
 *                     history …) moves to the kept file; what the kept file lacks (code, e-mail, login, lead, number) comes from the other; the other is closed
 *                     (deleted_at, merged_into_id), never erased — erasing a client erases their payments (the foreign keys cascade).
 *   undoClient        puts one merge back from what mergeClient returned.
 *   moneyOf           the payments (count, total) and the money paid before the system of some files: a merge must leave the sum unchanged.
 *   previewMerge / mergeClientFiles / undoClientMerge — the button's three steps: the two files side by side with what refuses the merge, the merge in one
 *                     transaction with its undo record (client_merge_audit), and «تراجع».
 *
 * The kept file keeps its own name, seller and branch; no lead's seller or branch is touched; no message goes to any client.
 */

const { uuidv4 } = require('./id');
const { BRANCH_LABELS_AR } = require('../constants/branches');
const { followClientIdentity } = require('./clientIdentityCopies');
// Asked for when a merge writes, not when this file is read: clientHistory opens lib/db, and a tool reads its .env only after its requires.
const logClientEvent = (...args) => require('./clientHistory').logClientEvent(...args);

const fold = value => String(value || '').trim()
  .replace(/[ً-ْـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').replace(/\s+/g, ' ').toLowerCase();
const TEST_NAME = /\b(qa|test)\b|تجريبي|اختبار|كلود|@/i;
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

/** Every payment row (any status, removed or not) and the money paid before the system, of some files: { n, total (piastres), prior }. */
async function moneyOf(conn, tenantId, ids) {
  const [[pay]] = await conn.query(
    'SELECT COUNT(*) AS n, COALESCE(SUM(COALESCE(amount_egp, amount)), 0) AS total FROM payments WHERE tenant_id = ? AND subscriber_id IN (?)', [tenantId, ids]);
  const [[prior]] = await conn.query('SELECT COALESCE(SUM(prior_paid), 0) AS total FROM client_item_money WHERE tenant_id = ? AND subscriber_id IN (?)', [tenantId, ids]);
  return { n: Number(pay.n), total: Math.round(Number(pay.total) * 100), prior: Math.round(Number(prior.total) * 100) };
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
  // The orders, consultations, tickets … that moved carry the other file's name and number: they take the kept file's, and so do its lead and login (one person, one name).
  await followClientIdentity(conn, { tenantId, subscriberId: keepId });
  // The closed file names the one it went into: a login still tied to it signs in to that one (lib/subscriberIdentity.js).
  await conn.query('UPDATE subscribers SET deleted_at = COALESCE(deleted_at, NOW()), merged_into_id = ? WHERE tenant_id = ? AND id = ?', [keepId, tenantId, mergeId]);
  await conn.query('DELETE FROM client_list_facts WHERE tenant_id = ? AND subscriber_id IN (?, ?)', [tenantId, keepId, mergeId]).catch(() => {});
  await logClientEvent(conn, { tenantId, subscriberId: keepId, action: 'merged', actor, label: `اتدمج معاه ملف مكرر ${gone.client_code || gone.name || mergeId} (${reason}) — مدفوعاته وكورساته اتنقلت هنا` }).catch(() => {});
  await logClientEvent(conn, { tenantId, subscriberId: mergeId, action: 'merged', actor, label: `اتدمج في ${keep.client_code || keep.name || keepId} واتقفل (${reason})` }).catch(() => {});
  return { ...backup, set, closed };
}

// A backup that went through JSON has its dates as ISO text, which a DATETIME column refuses (or IGNORE turns into zeros).
const asStored = value => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z$/.test(value) ? new Date(value) : value);

/** Puts one merge back from its backup: the moved rows to the other file, both files' columns as they were. */
async function undoClient(conn, tenantId, entry) {
  for (const moved of entry.moved) {
    for (const row of moved.rows) {
      const keyColumns = moved.key;
      const values = keyColumns.map(column => (column === moved.column ? entry.keep.id : asStored(row[column])));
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
  // The copies that went back take their own file's name and number again (the kept file's first, so a lead given back ends with its own client's name).
  for (const row of [entry.keep, entry.gone]) await followClientIdentity(conn, { tenantId, subscriberId: row.id });
}

// ── The «دمج» button ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

/** A refusal the route answers with its status; `code` names it for the screen. */
const refusal = (status, code, message) => Object.assign(new Error(message), { statusCode: status, code });
const branchName = branch => BRANCH_LABELS_AR[String(branch || '').toUpperCase()] || branch || 'من غير فرع';
const fileLabel = file => `${file.name || 'بدون اسم'}${file.code ? ` (#${file.code})` : ''}`;

/** One file as the preview shows it: who, numbers, branch, seller, money, courses, site login. */
async function describeFile(db, tenantId, id) {
  const [[row]] = await db.query(
    `SELECT s.id, s.client_code, s.name, s.phone, s.phone2, s.email, s.branch, s.assigned_sales_id, s.assigned_sales_name, s.lead_id, s.firebase_uid,
            s.deleted_at, s.merged_into_id, s.created_at, ${PAID_SQL} AS paid,
            (SELECT COUNT(*) FROM payments p WHERE p.subscriber_id = s.id AND p.deleted_at IS NULL) AS payments
       FROM subscribers s WHERE s.tenant_id = ? AND s.id = ?`, [tenantId, id]);
  if (!row) return null;
  const [courses] = await db.query(
    `SELECT COALESCE(c.title, e.course_id) AS title FROM enrollments e LEFT JOIN courses c ON c.id = e.course_id
      WHERE e.tenant_id = ? AND e.subscriber_id = ? ORDER BY e.enrolled_at`, [tenantId, id]);
  const [[login]] = row.firebase_uid
    ? await db.query('SELECT id, email, phone FROM users WHERE tenant_id = ? AND id = ?', [tenantId, row.firebase_uid])
    : [[null]];
  const [prior] = await db.query('SELECT item_key FROM client_item_money WHERE tenant_id = ? AND subscriber_id = ? AND prior_paid > 0', [tenantId, id]);
  return {
    id: row.id, code: row.client_code || null, name: row.name || '', phones: [row.phone, row.phone2].filter(Boolean), email: row.email || null,
    branch: row.branch || null, branchName: branchName(row.branch), seller: row.assigned_sales_name || null, sellerId: row.assigned_sales_id || null,
    leadId: row.lead_id || null, paid: Math.round(Number(row.paid) || 0), payments: Number(row.payments) || 0,
    courses: courses.map(course => course.title), login: login ? { email: login.email || null, phone: login.phone || null } : null,
    archived: Boolean(row.deleted_at), mergedIntoId: row.merged_into_id || null, createdAt: row.created_at,
    priorItems: prior.map(item => item.item_key),
  };
}

/**
 * What stands in the way of merging `merge` into `keep`, each with an Arabic reason. `confirmable` ones (two branches, two online markets) go ahead once the
 * admin confirms the file kept; the others never do.
 */
function refusalsOf(keep, merge) {
  const out = [];
  if (keep.id === merge.id) return [{ code: 'SAME_FILE', message: 'ده نفس الملف — اختار ملف تاني تدمجه فيه' }];
  for (const file of [keep, merge]) {
    if (file.archived) {
      out.push({ code: 'ARCHIVED', message: `الملف ${fileLabel(file)} ${file.mergedIntoId ? 'اتدمج قبل كده في ملف تاني' : 'متأرشف'} — رجّعه من «الأرشيف» الأول لو محتاج تدمجه` });
    }
  }
  if (String(keep.branch || '').toUpperCase() === 'TAGAMOA') out.push({ code: 'TAGAMOA', message: 'فرع التجمع واقف — مينفعش الملف اللي هيفضل يكون في التجمع' });
  if (keep.login && merge.login) {
    out.push({ code: 'TWO_LOGINS', message: `الملفين ليهم دخول على الموقع (${keep.login.email || keep.login.phone || '—'} / ${merge.login.email || merge.login.phone || '—'}) — امسح دخول واحد منهم الأول من «تسجيلات الدخول»، العميل يقول بيدخل بأنهي واحد` });
  }
  const both = keep.priorItems.filter(item => merge.priorItems.includes(item));
  if (both.length) out.push({ code: 'PRIOR_MONEY', message: 'الملفين عليهم فلوس قبل السيستم على نفس الكورس — صحّح الرقم في ملف منهم الأول (مش هنجمعهم ونعدّ الفلوس مرتين)' });
  const a = String(keep.branch || ''); const b = String(merge.branch || '');
  if (a.toUpperCase() !== b.toUpperCase()) {
    const markets = a.toUpperCase().startsWith('ONLINE_') && b.toUpperCase().startsWith('ONLINE_');
    out.push({
      code: markets ? 'MARKETS_DIFFER' : 'BRANCHES_DIFFER', confirmable: true,
      message: `الملفين في ${markets ? 'سوقين مختلفين في الأونلاين' : 'فرعين مختلفين'} (${keep.branchName} / ${merge.branchName}) — الملف اللي هيفضل هيفضل في ${keep.branchName} ومع بيّاعه. أكّد لو ده المطلوب`,
    });
  }
  return out;
}

const publicFile = ({ priorItems, ...file }) => file;

/** The two files side by side, what the kept one becomes, and what refuses the merge. Writes nothing. */
async function previewMerge(db, { tenantId, keepId, mergeId }) {
  if (!keepId || !mergeId) throw refusal(400, 'MISSING', 'اختار الملفين');
  const [keep, merge] = await Promise.all([describeFile(db, tenantId, keepId), describeFile(db, tenantId, mergeId)]);
  if (!keep || !merge) throw refusal(404, 'NOT_FOUND', 'الملف مش موجود');
  const refusals = refusalsOf(keep, merge);
  return {
    keep: publicFile(keep), merge: publicFile(merge), refusals,
    canMerge: refusals.every(item => item.confirmable), needsConfirm: refusals.some(item => item.confirmable),
    after: { paid: keep.paid + merge.paid, payments: keep.payments + merge.payments, courses: [...new Set([...keep.courses, ...merge.courses])] },
  };
}

// What the undo record keeps of each file: what undoClient writes back, and the name for the screen — not whole rows (pictures sat inline in some, 77 KB each).
const FILE_COLUMNS = ['id', 'client_code', 'name', 'email', 'firebase_uid', 'lead_id', 'phone', 'phone2', 'notes', 'deleted_at', 'merged_into_id'];
const pick = (row, columns) => Object.fromEntries(columns.map(column => [column, row[column] ?? null]));
const undoRecord = entry => ({
  keep: pick(entry.keep, FILE_COLUMNS), gone: pick(entry.gone, FILE_COLUMNS), set: entry.set, closed: entry.closed,
  moved: entry.moved.map(moved => ({ table: moved.table, column: moved.column, key: moved.key, left: moved.left, rows: moved.rows.map(row => pick(row, moved.key)) })),
});

/**
 * Merges `mergeId` into `keepId` in one transaction, checked before it commits: no payment left on the closed file, and the payments' count and total and
 * the money paid before the system unchanged on the kept one. Writes the undo record. Returns { id (of the undo record), keep, moved }.
 */
async function mergeClientFiles(pool, { tenantId, keepId, mergeId, actor, reason, confirmBranches = false }) {
  if (!keepId || !mergeId) throw refusal(400, 'MISSING', 'اختار الملفين');
  const why = String(reason || '').trim().slice(0, 300) || 'دمج يدوي من قاعدة العملاء';
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // Both files locked, in one order, before they are read: two admins merging the same pair wait for each other.
    await conn.query('SELECT id FROM subscribers WHERE tenant_id = ? AND id IN (?) ORDER BY id FOR UPDATE', [tenantId, [keepId, mergeId].map(String).sort()]);
    const [keep, merge] = [await describeFile(conn, tenantId, keepId), await describeFile(conn, tenantId, mergeId)];
    if (!keep || !merge) throw refusal(404, 'NOT_FOUND', 'الملف مش موجود');
    const refusals = refusalsOf(keep, merge);
    const hard = refusals.find(item => !item.confirmable);
    if (hard) throw refusal(409, hard.code, hard.message);
    const ask = refusals.find(item => item.confirmable);
    if (ask && !confirmBranches) throw refusal(409, ask.code, ask.message);
    const before = await moneyOf(conn, tenantId, [keepId, mergeId]);
    const entry = await mergeClient(conn, { tenantId, keepId, mergeId, tables: await clientTables(conn), actor, reason: why });
    const left = await moneyOf(conn, tenantId, [mergeId]);
    const after = await moneyOf(conn, tenantId, [keepId]);
    if (left.n || left.prior || after.n !== before.n || after.total !== before.total || after.prior !== before.prior) {
      throw refusal(409, 'MONEY_CHANGED', `الدمج اتلغى ومفيش حاجة اتغيرت: الفلوس مكانتش هتطلع مظبوطة (${before.n} دفعة بـ ${before.total / 100} ← ${after.n} دفعة بـ ${after.total / 100}، فاضل على الملف التاني ${left.n})`);
    }
    const id = uuidv4();
    await conn.query(
      'INSERT INTO client_merge_audit (id, tenant_id, keep_id, merged_id, actor, reason, snapshot_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, tenantId, keepId, mergeId, actor ? String(actor).slice(0, 255) : null, why, JSON.stringify(undoRecord(entry))]);
    await conn.commit();
    return { id, keep: publicFile(await describeFile(pool, tenantId, keepId)), moved: entry.moved.reduce((sum, moved) => sum + moved.rows.length - moved.left, 0) };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally { conn.release(); }
}

/** «تراجع»: puts one merge of the button back — both files and every row that moved — once, and only while the two files are as the merge left them. */
async function undoClientMerge(pool, { tenantId, id, actor }) {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const [[audit]] = await conn.query('SELECT * FROM client_merge_audit WHERE tenant_id = ? AND id = ? FOR UPDATE', [tenantId, id]);
    if (!audit) throw refusal(404, 'NOT_FOUND', 'عملية الدمج دي مش موجودة');
    if (audit.reverted_at) throw refusal(409, 'ALREADY_UNDONE', 'الدمج ده اترجع قبل كده');
    await conn.query('SELECT id FROM subscribers WHERE tenant_id = ? AND id IN (?) ORDER BY id FOR UPDATE', [tenantId, [audit.keep_id, audit.merged_id].sort()]);
    const [[keep]] = await conn.query('SELECT id, deleted_at FROM subscribers WHERE tenant_id = ? AND id = ?', [tenantId, audit.keep_id]);
    const [[gone]] = await conn.query('SELECT id, deleted_at, merged_into_id FROM subscribers WHERE tenant_id = ? AND id = ?', [tenantId, audit.merged_id]);
    if (!keep || keep.deleted_at) throw refusal(409, 'KEPT_CLOSED', 'الملف اللي اتدمج فيه اتقفل أو اتدمج في ملف تاني بعدها — رجّعه الأول');
    if (!gone || !gone.deleted_at || gone.merged_into_id !== audit.keep_id) throw refusal(409, 'CHANGED', 'الملف المدموج اتغيّر بعد الدمج — مينفعش يترجع من هنا');
    const entry = JSON.parse(audit.snapshot_json);
    const before = await moneyOf(conn, tenantId, [audit.keep_id, audit.merged_id]);
    try {
      await undoClient(conn, tenantId, entry);
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') throw refusal(409, 'TAKEN', 'كود أو إيميل أو دخول الملف المدموج اتاخد من ملف تاني بعد الدمج — مينفعش يترجع من هنا');
      throw error;
    }
    const after = await moneyOf(conn, tenantId, [audit.keep_id, audit.merged_id]);
    if (after.n !== before.n || after.total !== before.total || after.prior !== before.prior) throw refusal(409, 'MONEY_CHANGED', 'التراجع اتلغى: الفلوس مكانتش هتطلع مظبوطة');
    await conn.query('UPDATE client_merge_audit SET reverted_at = NOW(), reverted_by = ? WHERE tenant_id = ? AND id = ?', [actor ? String(actor).slice(0, 255) : null, tenantId, id]);
    await conn.query('DELETE FROM client_list_facts WHERE tenant_id = ? AND subscriber_id IN (?, ?)', [tenantId, audit.keep_id, audit.merged_id]).catch(() => {});
    const keptName = entry.keep.client_code || entry.keep.name || audit.keep_id;
    const goneName = entry.gone.client_code || entry.gone.name || audit.merged_id;
    await logClientEvent(conn, { tenantId, subscriberId: audit.keep_id, action: 'unmerged', actor, label: `تراجع عن دمج ${goneName} — مدفوعاته وكورساته رجعت لملفه` });
    await logClientEvent(conn, { tenantId, subscriberId: audit.merged_id, action: 'unmerged', actor, label: `تراجع عن الدمج في ${keptName} — الملف رجع زي ما كان` });
    await conn.commit();
    return { keepId: audit.keep_id, mergedId: audit.merged_id };
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally { conn.release(); }
}

module.exports = {
  PAID_SQL, fold, samePerson, realNumber, clientTables, moneyOf, mergeClient, undoClient,
  describeFile, refusalsOf, previewMerge, mergeClientFiles, undoClientMerge,
};
