'use strict';
/**
 * Which of the database's links between tables can be made real foreign keys, read from the database itself (15 Dec 2026, the owner:
 * «تعديلات ربط الجدوال دي لازم تتعمل»). READ-ONLY: the session is set read-only before the first query, and nothing is written, ever.
 *
 * For every column that points at another table's row — subscriber_id, payment_id, assigned_sales_id … (the list is LINKS below, plus any
 * <name>_id column whose table is found) — and has no foreign key yet, it reports:
 *   orphans     rows whose value names a row that does not exist (the key cannot be added while they are there), with a few of the values
 *   types       whether the column's type, character set and collation match the id it points at (a key between unlike columns is refused)
 *   engine      whether both tables are InnoDB
 *
 *   DB_HOST=… DB_PORT=… DB_USER=… DB_PASSWORD=… DB_NAME=… node tools/table-links-check.cjs [--json] [--only=table]
 *   DB_SOCKET=/run/mysqld/mysqld.sock DB_USER=root DB_NAME=… node tools/table-links-check.cjs
 *
 * Starts only when DB_USER and DB_NAME are in the environment (no .env is read). Exit code: 0 = every link is clean, 1 = some have orphans
 * or mismatched types, 2 = could not run.
 */
const mysql = require('mysql2/promise');

// Columns whose name does not say the table they point at. [table, column, parent table]; '*' means every table with that column.
const LINKS = [
  ['*', 'assigned_sales_id', 'staff'], ['*', 'assigned_cs_id', 'staff'], ['*', 'client_cs_id', 'staff'], ['*', 'blamed_staff_id', 'staff'],
  ['*', 'assigned_to_id', 'staff'], ['*', 'reception_id', 'staff'], ['*', 'owner_staff_id', 'staff'], ['staff', 'manager_id', 'staff'],
  ['*', 'refund_of_payment_id', 'payments'], ['*', 'suggested_subscriber_id', 'subscribers'], ['*', 'enrolled_course_id', 'courses'],
  ['subscribers', 'merged_into_id', 'subscribers'], ['leads', 'merged_into_lead_id', 'leads'], ['*', 'refund_request_id', 'refund_requests'],
  ['*', 'certificate_request_id', 'certificate_requests'], ['*', 'plan_id', 'installment_plans'], ['*', 'client_id', 'subscribers'],
];
// <name>_id → table, where the table's name is not simply <name>s.
const NAMED = { subscriber: 'subscribers', lead: 'leads', payment: 'payments', staff: 'staff', course: 'courses', bundle: 'bundles',
  branch: 'branches', order: 'orders', user: 'users', round: 'daqqi_rounds', enrollment: 'enrollments', refund: 'refunds',
  ticket: 'support_tickets', job: 'job_postings', department: 'departments', box: 'expense_boxes' };
// Columns that look like links and are not: ids from outside (Facebook, Paymob, WhatsApp), and columns that hold either of two kinds.
const NOT_LINKS = new Set(['transaction_id', 'fb_lead_id', 'fb_form_id', 'instagram_id', 'provider_message_id', 'tenant_id', 'national_id',
  'item_id', 'source_id', 'thread_id', 'channel_id', 'session_id', 'active_session_id', 'external_id', 'linked_transfer_id', 'idempotency_key']);

// Columns that hold either of two kinds on purpose: a completion's course_id is a course or a track (migration 420 took its key off).
const EITHER_KIND = new Set(['course_completions.course_id']);

const arg = name => (process.argv.find(a => a.startsWith(`--${name}=`)) || '').split('=')[1];

async function candidates(conn) {
  const [columns] = await conn.query(
    `SELECT c.TABLE_NAME AS t, c.COLUMN_NAME AS col, c.COLUMN_TYPE AS type, c.CHARACTER_SET_NAME AS cs, c.COLLATION_NAME AS coll, c.IS_NULLABLE AS nullable,
            c.COLUMN_DEFAULT AS def, tb.ENGINE AS engine
       FROM information_schema.COLUMNS c JOIN information_schema.TABLES tb ON tb.TABLE_SCHEMA = c.TABLE_SCHEMA AND tb.TABLE_NAME = c.TABLE_NAME
      WHERE c.TABLE_SCHEMA = DATABASE() AND tb.TABLE_TYPE = 'BASE TABLE'`);
  const [keys] = await conn.query(
    `SELECT TABLE_NAME AS t, COLUMN_NAME AS col FROM information_schema.KEY_COLUMN_USAGE
      WHERE TABLE_SCHEMA = DATABASE() AND REFERENCED_TABLE_NAME IS NOT NULL`);
  const linked = new Set(keys.map(k => `${k.t}.${k.col}`));
  const byTable = new Map();
  for (const c of columns) { if (!byTable.has(c.t)) byTable.set(c.t, new Map()); byTable.get(c.t).set(c.col, c); }
  const parentOf = (table, col) => {
    const explicit = LINKS.find(([t, c]) => (t === '*' || t === table) && c === col);
    if (explicit) return explicit[2];
    if (NOT_LINKS.has(col) || !/_id$/.test(col)) return null;
    const name = col.replace(/_id$/, '');
    return NAMED[name] || (byTable.has(`${name}s`) ? `${name}s` : null);
  };
  const out = [];
  for (const [table, cols] of byTable) {
    if (arg('only') && table !== arg('only')) continue;
    for (const [col, c] of cols) {
      const parent = parentOf(table, col);
      if (!parent || !byTable.has(parent) || !byTable.get(parent).has('id') || linked.has(`${table}.${col}`)) continue;
      if ((parent === table && col === 'id') || EITHER_KIND.has(`${table}.${col}`)) continue;
      out.push({ table, col, parent, child: c, parentId: byTable.get(parent).get('id') });
    }
  }
  return out.sort((a, b) => `${a.table}.${a.col}`.localeCompare(`${b.table}.${b.col}`));
}

async function check(conn, link) {
  const q = name => `\`${name}\``;
  const [[{ orphans, total }]] = await conn.query(
    `SELECT SUM(p.id IS NULL) AS orphans, COUNT(*) AS total FROM ${q(link.table)} c LEFT JOIN ${q(link.parent)} p ON p.id = c.${q(link.col)}
      WHERE c.${q(link.col)} IS NOT NULL AND c.${q(link.col)} <> ''`);
  const [samples] = Number(orphans) ? await conn.query(
    `SELECT c.${q(link.col)} AS value, COUNT(*) AS n FROM ${q(link.table)} c LEFT JOIN ${q(link.parent)} p ON p.id = c.${q(link.col)}
      WHERE c.${q(link.col)} IS NOT NULL AND c.${q(link.col)} <> '' AND p.id IS NULL GROUP BY c.${q(link.col)} ORDER BY n DESC LIMIT 5`) : [[]];
  const [[{ empty }]] = await conn.query(`SELECT COUNT(*) AS empty FROM ${q(link.table)} WHERE ${q(link.col)} = ''`);
  const typeOk = String(link.child.type).replace(/\(\d+\)/, '') === String(link.parentId.type).replace(/\(\d+\)/, '')
    && link.child.cs === link.parentId.cs && link.child.coll === link.parentId.coll;
  return {
    link: `${link.table}.${link.col} → ${link.parent}.id`, rows: Number(total), orphans: Number(orphans || 0), empty: Number(empty),
    nullable: link.child.nullable === 'YES', default: link.child.def,
    typeOk, childType: `${link.child.type} ${link.child.coll || ''}`.trim(), parentType: `${link.parentId.type} ${link.parentId.coll || ''}`.trim(),
    engineOk: link.child.engine === 'InnoDB' && link.parentId.engine === 'InnoDB',
    samples: samples.map(s => `${String(s.value).slice(0, 40)} ×${s.n}`),
  };
}

async function main() {
  if (!process.env.DB_USER || !process.env.DB_NAME) { console.error('DB_USER and DB_NAME are needed'); return 2; }
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST || '127.0.0.1', port: Number(process.env.DB_PORT || 3306), socketPath: process.env.DB_SOCKET || undefined,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD || undefined, database: process.env.DB_NAME,
  });
  try {
    await conn.query('SET SESSION TRANSACTION READ ONLY');
    await conn.query('START TRANSACTION READ ONLY');
    const results = [];
    for (const link of await candidates(conn)) results.push(await check(conn, link));
    await conn.query('ROLLBACK');
    if (process.argv.includes('--json')) console.log(JSON.stringify(results, null, 1));
    else {
      const bad = results.filter(r => r.orphans || r.empty || !r.typeOk || !r.engineOk);
      console.log(`${results.length} links without a foreign key; ${results.length - bad.length} clean, ${bad.length} need a look`);
      for (const r of bad) {
        console.log(`${r.link}: ${r.rows} rows, ${r.orphans} orphans, ${r.empty} empty${r.typeOk ? '' : `, TYPE ${r.childType} vs ${r.parentType}`}`
          + `${r.engineOk ? '' : ', NOT INNODB'}${r.nullable ? '' : ', NOT NULL'}${r.samples.length ? ` — ${r.samples.join(', ')}` : ''}`);
      }
      console.log('clean: ' + results.filter(r => !bad.includes(r)).map(r => r.link).join('; '));
    }
    return results.some(r => r.orphans || r.empty || !r.typeOk || !r.engineOk) ? 1 : 0;
  } finally { await conn.end().catch(() => {}); }
}

if (require.main === module) main().then(code => process.exit(code), error => { console.error(error.message); process.exit(2); });
module.exports = { candidates, check };
