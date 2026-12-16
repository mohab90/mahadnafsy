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
 *   moneyOf           the payments (count, total) and the money paid before the system of some files: a merge must leave the payments unchanged.
 *   joinSharedItems   old money on one course in both files: the kept file keeps the larger figure (the owner, 10 Dec 2026: «المبلغ الأكبر»); joinedItemsBack undoes it.
 *   keepOneLogin      both files have a site login: the kept file keeps the chosen one, the other is closed, never deleted (the owner, 10 Dec 2026:
 *                     «لازم العميل يكون له حساب واحد»); loginUse says which is used more; oneLoginBack undoes it.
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

/**
 * The facts a client file holds once (a unique key with the client in it), by what makes two rows the same fact. A row of the merged file that the kept file
 * already holds cannot move (UPDATE IGNORE leaves it); it joins the kept file's row as `join` says, and is removed. A certificate, a certificate request and a
 * referral code are not here: each has its own code or money, so a second one stays on the closed file and the merge says how many (`left`).
 */
const later = (a, b) => (!a || !b ? null : (new Date(a) > new Date(b) ? a : b));
const earlier = (a, b) => (!a ? b : !b ? a : (new Date(a) < new Date(b) ? a : b));
const most = (a, b) => (a == null ? b : b == null ? a : Math.max(Number(a), Number(b)));
/** The access an enrollment gives today, to compare two: open beats closed, full beats limited, more lectures, then the later (or no) end. */
const accessOf = row => {
  const open = row.status === 'active' && !row.revoked_at && (!row.expiry_date || new Date(row.expiry_date) > new Date()) ? 1 : 0;
  const full = String(row.access_type || 'full').toLowerCase() === 'limited' ? 0 : 1;
  return [open, full, full ? 0 : Number(row.lecture_limit) || 0, row.expiry_date ? new Date(row.expiry_date).getTime() : Infinity];
};
const stronger = (a, b) => { const x = accessOf(a); const y = accessOf(b); for (let i = 0; i < x.length; i += 1) if (x[i] !== y[i]) return x[i] > y[i] ? a : b; return a; };
const SAME_FACT = {
  enrollments: {
    by: ['course_id'],
    join: (kept, other) => {
      const access = stronger(kept, other);
      return {
        status: access.status, access_type: access.access_type, lecture_limit: access.lecture_limit, expiry_date: access.expiry_date,
        entitlement_source: access.entitlement_source, revoked_at: access.revoked_at, revoked_by: access.revoked_by,
        enrolled_at: earlier(kept.enrolled_at, other.enrolled_at), progress_percent: most(kept.progress_percent, other.progress_percent),
        completed_at: earlier(kept.completed_at, other.completed_at), certificate_issued: most(kept.certificate_issued, other.certificate_issued),
        certificate_issued_at: earlier(kept.certificate_issued_at, other.certificate_issued_at), attended_lectures: most(kept.attended_lectures, other.attended_lectures),
        course_start_date: kept.course_start_date || other.course_start_date, course_end_date: kept.course_end_date || other.course_end_date,
      };
    },
  },
  lecture_progress: { by: ['lecture_id'], join: (kept, other) => ({ progress_pct: most(kept.progress_pct, other.progress_pct), completed_at: earlier(kept.completed_at, other.completed_at) }) },
  lecture_completions: { by: ['lecture_id'] },
  daqqi_attendees: {
    by: ['round_id'],
    join: (kept, other) => ({ booked_at: earlier(kept.booked_at, other.booked_at), amount_paid: most(kept.amount_paid, other.amount_paid), attended_lectures: most(kept.attended_lectures, other.attended_lectures) }),
  },
  daqqi_attendance_events: { by: ['round_id', 'session_number'] },
  live_stream_attendance: { by: ['stream_id'] },
  cohort_members: { by: ['cohort_id'] },
  community_post_likes: { by: ['post_id'] },
  forum_upvotes: { by: ['post_id'] },
  course_ratings: { by: ['course_id'] },
  dokki_certificate_request_items: { by: ['request_id'] },
  client_course_dates: { by: ['item_id'], join: (kept, other) => Object.fromEntries(Object.keys(other).filter(c => !['tenant_id', 'subscriber_id', 'item_id'].includes(c) && kept[c] == null && other[c] != null).map(c => [c, other[c]])) },
  subscriber_course_branches: { by: ['item_key'] },
  // The same payment's points written to both files: counting them twice was the duplicate.
  loyalty_ledger: { by: ['reference_type', 'reference_id'] },
  purged_institute_certificates: { by: ['course_id'] },
  backfill_263_dokki_owners: { by: [] },
  client_list_facts: { by: [] },
};

/** The rows of `spec` that stayed on the merged file: each joins the kept file's same fact and is removed. Returns { table, key, keptBefore, dropped } or null. */
async function settleLeftovers(conn, { spec, where, params, keepId, tenantId }) {
  const fact = SAME_FACT[spec.table];
  if (!fact) return null;
  const [rows] = await conn.query(`SELECT * FROM ${spec.table} WHERE ${where}`, params);
  if (!rows.length) return null;
  const out = { table: spec.table, column: spec.column, key: spec.key, keptBefore: [], dropped: [] };
  for (const row of rows) {
    const match = [`${spec.column} = ?`, ...fact.by.map(column => `${column} = ?`), ...(spec.tenant ? ['tenant_id = ?'] : [])];
    const [[kept]] = await conn.query(`SELECT * FROM ${spec.table} WHERE ${match.join(' AND ')} FOR UPDATE`, [keepId, ...fact.by.map(column => row[column]), ...(spec.tenant ? [tenantId] : [])]);
    if (!kept) continue;
    const set = fact.join ? fact.join(kept, row) : {};
    const changed = Object.keys(set).filter(column => column in kept && String(set[column] ?? '') !== String(kept[column] ?? '') && !(set[column] instanceof Date && kept[column] instanceof Date && +set[column] === +kept[column]));
    if (changed.length) {
      out.keptBefore.push(kept);
      await conn.query(`UPDATE ${spec.table} SET ${changed.map(column => `${column} = ?`).join(', ')} WHERE ${spec.key.map(column => `${column} = ?`).join(' AND ')}`,
        [...changed.map(column => set[column]), ...spec.key.map(column => kept[column])]);
    }
    await conn.query(`DELETE FROM ${spec.table} WHERE ${spec.key.map(column => `${column} = ?`).join(' AND ')}`, spec.key.map(column => row[column]));
    out.dropped.push(row);
  }
  return out.dropped.length ? out : null;
}

/** Merges one client file into another inside `conn`'s transaction; returns its backup. */
async function mergeClient(conn, { tenantId, keepId, mergeId, tables, actor, reason = 'نفس الرقم' }) {
  const [[keep]] = await conn.query('SELECT * FROM subscribers WHERE tenant_id = ? AND id = ? FOR UPDATE', [tenantId, keepId]);
  const [[gone]] = await conn.query('SELECT * FROM subscribers WHERE tenant_id = ? AND id = ? FOR UPDATE', [tenantId, mergeId]);
  if (!keep || !gone) throw new Error(`client missing: ${keepId} / ${mergeId}`);
  const backup = { keep, gone, moved: [], settled: [] };
  // A file staff had already closed moves nothing: its payments were mostly typed again on the live file (the 900 of 30 Sep in both «أمل رجب» files, 3 Dec
  // 2026), and moving them would count that money twice. It only gives up its number, which is what kept the one phone format from finishing.
  const closed = Boolean(gone.deleted_at);
  for (const spec of closed ? [] : tables) {
    const where = `${spec.column} = ?${spec.tenant ? ' AND tenant_id = ?' : ''}`;
    const params = [mergeId, ...(spec.tenant ? [tenantId] : [])];
    const [rows] = await conn.query(`SELECT * FROM ${spec.table} WHERE ${where}`, params);
    if (!rows.length) continue;
    await conn.query(`UPDATE IGNORE ${spec.table} SET ${spec.column} = ? WHERE ${where}`, [keepId, ...params]);
    // What could not move is a fact the kept file already holds (the same course, lecture, round …): it joins the kept file's row and goes (the owner, 14 Dec
    // 2026: «يبقي حساب واحد عليه كل حجوزاته ومدفوعاته» — a course in both files no longer stays on the closed one).
    const settled = await settleLeftovers(conn, { spec, where, params, keepId, tenantId });
    if (settled) backup.settled.push(settled);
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
  // First what joined the kept file's rows: the merged file's rows come back as they were and the kept rows take their own figures again. Then the rows
  // that moved go back; a kept file's own row under a key that names the client stays, because the merged file's row is back under it.
  for (const settled of entry.settled || []) {
    for (const row of settled.dropped) {
      const columns = Object.keys(row);
      await conn.query(`INSERT IGNORE INTO ${settled.table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`, columns.map(column => asStored(row[column])));
    }
    for (const row of settled.keptBefore) {
      const columns = Object.keys(row).filter(column => !settled.key.includes(column));
      if (!columns.length) continue;
      await conn.query(`UPDATE ${settled.table} SET ${columns.map(column => `${column} = ?`).join(', ')} WHERE ${settled.key.map(column => `${column} = ?`).join(' AND ')}`,
        [...columns.map(column => asStored(row[column])), ...settled.key.map(column => asStored(row[column]))]);
    }
  }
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

const cents = value => Math.round((Number(value) || 0) * 100);

/**
 * Old money on one course in both files (the owner, 10 Dec 2026: «المبلغ الأكبر»). Before mergeClient, inside its transaction: for every item both files hold a
 * client_item_money row for, the kept file's row takes the larger prior_paid of the two and its own agreed_price (else the other's), and the other's row is
 * removed. Returns { keep, gone } — both files' rows of those items as they were, for joinedItemsBack — and drop: how much (in piastres) the old money of the
 * two files together goes down by, so the money check expects the per-course maximum instead of the sum.
 */
async function joinSharedItems(conn, { tenantId, keepId, mergeId }) {
  const [rows] = await conn.query(
    'SELECT tenant_id, subscriber_id, item_key, agreed_price, prior_paid FROM client_item_money WHERE tenant_id = ? AND subscriber_id IN (?, ?) FOR UPDATE', [tenantId, keepId, mergeId]);
  const mine = new Map(rows.filter(row => row.subscriber_id === keepId).map(row => [row.item_key, row]));
  const out = { keep: [], gone: [], drop: 0 };
  for (const theirs of rows.filter(row => row.subscriber_id === mergeId)) {
    const kept = mine.get(theirs.item_key);
    if (!kept) continue;
    const larger = Math.max(cents(kept.prior_paid), cents(theirs.prior_paid));
    const prior = kept.prior_paid == null && theirs.prior_paid == null ? null : larger / 100;
    await conn.query('UPDATE client_item_money SET prior_paid = ?, agreed_price = COALESCE(agreed_price, ?) WHERE tenant_id = ? AND subscriber_id = ? AND item_key = ?',
      [prior, theirs.agreed_price, tenantId, keepId, theirs.item_key]);
    await conn.query('DELETE FROM client_item_money WHERE tenant_id = ? AND subscriber_id = ? AND item_key = ?', [tenantId, mergeId, theirs.item_key]);
    out.keep.push(kept); out.gone.push(theirs);
    out.drop += cents(kept.prior_paid) + cents(theirs.prior_paid) - larger;
  }
  return out;
}

/** Puts back what joinSharedItems changed: the kept file's rows as they were and the other file's rows again. Returns the change in old money (piastres). */
async function joinedItemsBack(conn, tenantId, items) {
  let change = 0;
  for (const row of items.keep) {
    const [[now]] = await conn.query('SELECT prior_paid FROM client_item_money WHERE tenant_id = ? AND subscriber_id = ? AND item_key = ?', [tenantId, row.subscriber_id, row.item_key]);
    change += cents(row.prior_paid) - cents(now?.prior_paid);
    await conn.query(
      'INSERT INTO client_item_money (tenant_id, subscriber_id, item_key, agreed_price, prior_paid) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE agreed_price = VALUES(agreed_price), prior_paid = VALUES(prior_paid)',
      [tenantId, row.subscriber_id, row.item_key, row.agreed_price, row.prior_paid]);
  }
  for (const row of items.gone) {
    const [[now]] = await conn.query('SELECT prior_paid FROM client_item_money WHERE tenant_id = ? AND subscriber_id = ? AND item_key = ?', [tenantId, row.subscriber_id, row.item_key]);
    change += cents(row.prior_paid) - cents(now?.prior_paid);
    await conn.query(
      'INSERT INTO client_item_money (tenant_id, subscriber_id, item_key, agreed_price, prior_paid) VALUES (?, ?, ?, ?, ?) ON DUPLICATE KEY UPDATE agreed_price = VALUES(agreed_price), prior_paid = VALUES(prior_paid)',
      [tenantId, row.subscriber_id, row.item_key, row.agreed_price, row.prior_paid]);
  }
  return change;
}

/** How much a site login is used: its sign-ins (login_history) and sessions (user_sessions) counted together, and the last of them. */
async function loginUse(db, tenantId, userId) {
  const [[row]] = await db.query(
    `SELECT (SELECT COUNT(*) FROM login_history WHERE tenant_id = ? AND user_id = ?) AS signIns, (SELECT MAX(created_at) FROM login_history WHERE tenant_id = ? AND user_id = ?) AS lastHistory,
            (SELECT COUNT(*) FROM user_sessions WHERE tenant_id = ? AND user_id = ?) AS sessions, (SELECT MAX(last_seen_at) FROM user_sessions WHERE tenant_id = ? AND user_id = ?) AS lastSession,
            (SELECT last_login FROM users WHERE tenant_id = ? AND id = ?) AS lastLogin`, Array(5).fill([tenantId, userId]).flat());
  const last = [row.lastHistory, row.lastSession, row.lastLogin].filter(Boolean).map(value => new Date(value)).sort((a, b) => b - a)[0] || null;
  return { signIns: Number(row.signIns) + Number(row.sessions), lastSignIn: last };
}

/**
 * Two site logins, one client (the owner, 10 Dec 2026: «لازم العميل يكون له حساب واحد»). Before mergeClient, inside its transaction: the kept file is tied to
 * `keepLogin`, the other login is closed — is_active 0, its sessions ended (session_version + 1, no active session) — never deleted. Returns what
 * oneLoginBack needs: both files' logins as they were and the closed login's is_active.
 */
async function keepOneLogin(conn, { tenantId, keepId, mergeId, keepLogin }) {
  const [files] = await conn.query('SELECT id, firebase_uid FROM subscribers WHERE tenant_id = ? AND id IN (?, ?)', [tenantId, keepId, mergeId]);
  const uidOf = id => files.find(file => file.id === id)?.firebase_uid || null;
  const before = { keepUid: uidOf(keepId), goneUid: uidOf(mergeId) };
  const closeId = [before.keepUid, before.goneUid].find(uid => uid && uid !== keepLogin);
  if (![before.keepUid, before.goneUid].includes(keepLogin) || !closeId) throw new Error('the login to keep is not one of the two files\' logins');
  const [[closed]] = await conn.query('SELECT id, is_active FROM users WHERE tenant_id = ? AND id = ? FOR UPDATE', [tenantId, closeId]);
  // Both give up their login first (one login, one file), then the kept file takes the one that stays.
  await conn.query('UPDATE subscribers SET firebase_uid = NULL WHERE tenant_id = ? AND id IN (?, ?)', [tenantId, keepId, mergeId]);
  await conn.query('UPDATE subscribers SET firebase_uid = ? WHERE tenant_id = ? AND id = ?', [keepLogin, tenantId, keepId]);
  await conn.query('UPDATE users SET is_active = 0, session_version = COALESCE(session_version, 0) + 1, active_session_id = NULL WHERE tenant_id = ? AND id = ?', [tenantId, closeId]);
  return { ...before, kept: keepLogin, closed: { id: closeId, isActive: closed ? closed.is_active : null } };
}

/** Puts back what keepOneLogin did: both files' logins as they were, and the closed login open again (its ended sessions stay ended). */
async function oneLoginBack(conn, tenantId, { keepId, mergeId }, login) {
  await conn.query('UPDATE subscribers SET firebase_uid = NULL WHERE tenant_id = ? AND id IN (?, ?)', [tenantId, keepId, mergeId]);
  for (const [id, uid] of [[keepId, login.keepUid], [mergeId, login.goneUid]]) {
    if (uid) await conn.query('UPDATE subscribers SET firebase_uid = ? WHERE tenant_id = ? AND id = ?', [uid, tenantId, id]);
  }
  await conn.query('UPDATE users SET is_active = ? WHERE tenant_id = ? AND id = ?', [login.closed.isActive ?? 1, tenantId, login.closed.id]);
  // Each login takes its own file's name and number again (the kept file's login had taken the kept file's).
  for (const id of [keepId, mergeId]) await followClientIdentity(conn, { tenantId, subscriberId: id });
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
  const [items] = await db.query(
    `SELECT m.item_key, m.prior_paid, COALESCE(c.title, b.title, m.item_key) AS title FROM client_item_money m
       LEFT JOIN courses c ON c.id = m.item_key LEFT JOIN bundles b ON m.item_key = CONCAT('bundle:', b.id)
      WHERE m.tenant_id = ? AND m.subscriber_id = ?`, [tenantId, id]);
  return {
    id: row.id, code: row.client_code || null, name: row.name || '', phones: [row.phone, row.phone2].filter(Boolean), email: row.email || null,
    branch: row.branch || null, branchName: branchName(row.branch), seller: row.assigned_sales_name || null, sellerId: row.assigned_sales_id || null,
    leadId: row.lead_id || null, paid: Math.round(Number(row.paid) || 0), payments: Number(row.payments) || 0,
    courses: courses.map(course => course.title),
    login: login ? { id: login.id, email: login.email || null, phone: login.phone || null, ...await loginUse(db, tenantId, login.id) } : null,
    archived: Boolean(row.deleted_at), mergedIntoId: row.merged_into_id || null, createdAt: row.created_at,
    items: items.map(item => ({ item: item.item_key, title: item.title, prior: Number(item.prior_paid) || 0 })),
  };
}

/**
 * What stands in the way of merging `merge` into `keep`, each with an Arabic reason. `confirmable` ones (two branches, two online markets) go ahead once the
 * admin confirms the file kept; the others never do. Two site logins and old money on one course twice are not refusals: the merge keeps one login and the
 * larger figure (keepOneLogin, joinSharedItems).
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

const publicFile = ({ items, ...file }) => file;

/**
 * The courses both files hold money for before the system (client_item_money on one item_key twice: the same sheet imported twice). The owner, 10 Dec 2026:
 * «المبلغ الأكبر» — the kept file keeps the larger figure, not the sum. Each: { item, title, keep, merge, kept } in pounds.
 */
const sharedPrior = (keep, merge) => keep.items.flatMap(mine => {
  const theirs = merge.items.find(item => item.item === mine.item);
  return theirs ? [{ item: mine.item, title: mine.title, keep: mine.prior, merge: theirs.prior, kept: Math.max(mine.prior, theirs.prior) }] : [];
});

/** Of two site logins, the one the client uses more (a tie keeps the kept file's) — the owner, 10 Dec 2026: «لازم العميل يكون له حساب واحد». */
const usedMore = (keep, merge) => (merge.login.signIns > keep.login.signIns ? merge.login.id : keep.login.id);

/** The two files side by side, what the kept one becomes, and what refuses the merge. Writes nothing. */
async function previewMerge(db, { tenantId, keepId, mergeId }) {
  if (!keepId || !mergeId) throw refusal(400, 'MISSING', 'اختار الملفين');
  const [keep, merge] = await Promise.all([describeFile(db, tenantId, keepId), describeFile(db, tenantId, mergeId)]);
  if (!keep || !merge) throw refusal(404, 'NOT_FOUND', 'الملف مش موجود');
  const refusals = refusalsOf(keep, merge);
  const prior = sharedPrior(keep, merge);
  const twoLogins = Boolean(keep.login && merge.login);
  return {
    keep: publicFile(keep), merge: publicFile(merge), refusals,
    canMerge: refusals.every(item => item.confirmable), needsConfirm: refusals.some(item => item.confirmable),
    // Both files' logins, with the one used more chosen; the admin may pick the other. Null when at most one file has a login (it simply stays).
    logins: twoLogins ? { options: [{ fileId: keep.id, ...keep.login }, { fileId: merge.id, ...merge.login }], suggested: usedMore(keep, merge) } : null,
    priorShared: prior.filter(item => item.keep > 0 && item.merge > 0),
    after: {
      paid: keep.paid + merge.paid - Math.round(prior.reduce((sum, item) => sum + item.keep + item.merge - item.kept, 0)),
      payments: keep.payments + merge.payments, courses: [...new Set([...keep.courses, ...merge.courses])],
    },
  };
}

// What the undo record keeps of each file: what undoClient writes back, and the name for the screen — not whole rows (pictures sat inline in some, 77 KB each).
const FILE_COLUMNS = ['id', 'client_code', 'name', 'email', 'firebase_uid', 'lead_id', 'phone', 'phone2', 'notes', 'deleted_at', 'merged_into_id'];
const pick = (row, columns) => Object.fromEntries(columns.map(column => [column, row[column] ?? null]));
const undoRecord = entry => ({
  keep: pick(entry.keep, FILE_COLUMNS), gone: pick(entry.gone, FILE_COLUMNS), set: entry.set, closed: entry.closed,
  moved: entry.moved.map(moved => ({ table: moved.table, column: moved.column, key: moved.key, left: moved.left, rows: moved.rows.map(row => pick(row, moved.key)) })),
  settled: entry.settled || [],
});

/**
 * Merges `mergeId` into `keepId` in one transaction, checked before it commits: no payment left on the closed file, the payments' count and total unchanged
 * on the kept one, and the money paid before the system the per-course larger figure of the two files. When both files have a site login, `keepLogin` (one of
 * them) stays on the kept file and the other is closed. Writes the undo record. Returns { id (of the undo record), keep, moved }.
 */
async function mergeClientFiles(pool, { tenantId, keepId, mergeId, actor, reason, confirmBranches = false, keepLogin = '' }) {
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
    const twoLogins = Boolean(keep.login && merge.login);
    if (twoLogins && ![keep.login.id, merge.login.id].includes(String(keepLogin || ''))) {
      throw refusal(409, 'CHOOSE_LOGIN', `الملفين ليهم دخول على الموقع (${keep.login.email || keep.login.phone || '—'} / ${merge.login.email || merge.login.phone || '—'}) — اختار حساب الدخول اللي يفضل، والتاني هيتقفل`);
    }
    const before = await moneyOf(conn, tenantId, [keepId, mergeId]);
    const items = await joinSharedItems(conn, { tenantId, keepId, mergeId });
    const login = twoLogins ? await keepOneLogin(conn, { tenantId, keepId, mergeId, keepLogin: String(keepLogin) }) : null;
    const entry = await mergeClient(conn, { tenantId, keepId, mergeId, tables: await clientTables(conn), actor, reason: why });
    const left = await moneyOf(conn, tenantId, [mergeId]);
    const after = await moneyOf(conn, tenantId, [keepId]);
    // The payments all move; the old money is the per-course larger figure where both files held one, else what there was.
    if (left.n || left.prior || after.n !== before.n || after.total !== before.total || after.prior !== before.prior - items.drop) {
      throw refusal(409, 'MONEY_CHANGED', `الدمج اتلغى ومفيش حاجة اتغيرت: الفلوس مكانتش هتطلع مظبوطة (${before.n} دفعة بـ ${before.total / 100} ← ${after.n} دفعة بـ ${after.total / 100}، فاضل على الملف التاني ${left.n})`);
    }
    if (login) {
      const [[kept]] = await conn.query('SELECT firebase_uid FROM subscribers WHERE tenant_id = ? AND id = ?', [tenantId, keepId]);
      const [[closed]] = await conn.query('SELECT is_active FROM users WHERE tenant_id = ? AND id = ?', [tenantId, login.closed.id]);
      if (kept.firebase_uid !== login.kept || (closed && Number(closed.is_active))) throw refusal(409, 'LOGIN_CHANGED', 'الدمج اتلغى ومفيش حاجة اتغيرت: حساب الدخول مكانش هيطلع مظبوط');
    }
    const id = uuidv4();
    await conn.query(
      'INSERT INTO client_merge_audit (id, tenant_id, keep_id, merged_id, actor, reason, snapshot_json) VALUES (?, ?, ?, ?, ?, ?, ?)',
      [id, tenantId, keepId, mergeId, actor ? String(actor).slice(0, 255) : null, why, JSON.stringify({ ...undoRecord(entry), items: { keep: items.keep, gone: items.gone }, login })]);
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
    let priorChange = 0;
    try {
      await undoClient(conn, tenantId, entry);
      if (entry.items) priorChange = await joinedItemsBack(conn, tenantId, entry.items);
      if (entry.login) await oneLoginBack(conn, tenantId, { keepId: audit.keep_id, mergeId: audit.merged_id }, entry.login);
    } catch (error) {
      if (error.code === 'ER_DUP_ENTRY') throw refusal(409, 'TAKEN', 'كود أو إيميل أو دخول الملف المدموج اتاخد من ملف تاني بعد الدمج — مينفعش يترجع من هنا');
      throw error;
    }
    const after = await moneyOf(conn, tenantId, [audit.keep_id, audit.merged_id]);
    if (after.n !== before.n || after.total !== before.total || after.prior !== before.prior + priorChange) throw refusal(409, 'MONEY_CHANGED', 'التراجع اتلغى: الفلوس مكانتش هتطلع مظبوطة');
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
  joinSharedItems, joinedItemsBack, loginUse, keepOneLogin, oneLoginBack,
  describeFile, refusalsOf, previewMerge, mergeClientFiles, undoClientMerge,
};
