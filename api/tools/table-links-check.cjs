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

// Links left without a foreign key on purpose by migration 492 (16 Dec 2026), each with its reason. They are reported apart and do not
// count as needing a look. A new link that is not here and has no key is reported as before.
const NOT_KEYED_BY_REASON = {
  "the branches table is empty on the live site and rows use names like 'branch-other'": [
    'accounts_payable_invoices.branch_id', 'bank_reconciliations.branch_id', 'budgets.branch_id',
    'cash_flow_forecast_assumptions.branch_id', 'consultations.branch_id', 'contact_messages.branch_id', 'crm_commissions.branch_id',
    'dokki_certificate_requests.branch_id', 'enrollments.branch_id', 'expenses.branch_id', 'financial_documents.branch_id',
    'inventory_items.branch_id', 'join_us_applications.branch_id', 'journal_entries.branch_id', 'leads.branch_id',
    'nps_responses.branch_id', 'orders.branch_id', 'payment_links.branch_id', 'payment_proofs.branch_id', 'payments.branch_id',
    'payroll_items.branch_id', 'payroll_runs.branch_id', 'physical_checkins.branch_id', 'physical_classrooms.branch_id',
    'recurring_expenses.branch_id', 'refund_requests.branch_id', 'staff.branch_id', 'subscribers.branch_id', 'support_tickets.branch_id',
  ],
  "a log or a one-off import table: it keeps what happened, even after the row is gone": [
    'ad_funnel_events.user_id', 'automation_log.lead_id', 'automation_log.subscriber_id', 'backfill_263_dokki_owners.reception_id',
    'backfill_263_dokki_owners.subscriber_id', 'backfill_305_lead_phones.lead_id', 'entitlement_events.course_id',
    'entitlement_events.subscriber_id', 'lead_timeline.lead_id', 'login_history.user_id', 'payment_audit_log.payment_id',
    'payment_audit_log.subscriber_id', 'purged_institute_certificates.course_id', 'purged_institute_certificates.subscriber_id',
    'wa_web_chats.lead_id', 'wa_web_chats.staff_id', 'wa_web_chats.subscriber_id', 'wa_web_messages.staff_id', 'wa_web_scheduled.staff_id',
    'wa_web_sessions.staff_id',
  ],
  "a course or track can be deleted for good, and the old id is kept on purpose": [
    'ai_content_drafts.course_id', 'certificate_requests.bundle_id', 'classroom_bookings.course_id', 'client_ratings.course_id',
    'course_ratings.course_id', 'course_waitlist.course_id', 'daqqi_waitlist.course_id', 'dokki_certificate_request_items.course_id',
    'dokki_certificate_requests.course_id', 'forum_posts.course_id', 'installment_plans.bundle_id', 'installment_plans.course_id',
    'instructor_fees.course_id', 'leads.enrolled_course_id', 'lecture_completions.course_id', 'lecture_progress.course_id',
    'live_sessions.course_id', 'online_presence.course_id', 'orders.bundle_id', 'orders.course_id', 'payment_proofs.bundle_id',
    'payment_proofs.course_id', 'subscriptions.bundle_id', 'subscriptions.course_id',
  ],
  "holds a marker or a copy kept for history, not always a row id": [
    'communications.staff_id', 'crm_commissions.payment_id', 'daqqi_attendance_events.round_id', 'dokki_certificate_requests.round_id',
    'leads.client_cs_id', 'loyalty_ledger.subscriber_id', 'referral_codes.subscriber_id', 'subscriber_subscriptions.plan_id',
  ],
  "history that must keep its id after the row it names is deleted": [
    'client_ratings.round_id', 'consultation_ratings.therapist_id', 'instructor_fees.daqqi_round_id', 'salary_payouts.payroll_item_id',
  ],
  "a cache rebuilt from the real tables": [
    'client_item_money.subscriber_id', 'client_list_facts.subscriber_id', 'subscriber_course_branches.subscriber_id',
  ],
  "a lecturer writes staff:<id> here": [
    'community_post_comments.subscriber_id', 'community_post_likes.subscriber_id', 'community_posts.subscriber_id',
  ],
  "kept after the employee leaves, read by name as history": [
    'crm_commissions.staff_id',
  ],
  "derived from the plan's payment list, rebuilt on every change, may hold an old id": [
    'installment_entries.payment_id',
  ],
  "derived from the plan, rebuilt on every change": [
    'installment_entries.subscriber_id',
  ],
  "'' means not assigned yet": [
    'leads.assigned_cs_id', 'leads.assigned_sales_id', 'subscribers.assigned_cs_id', 'subscribers.assigned_sales_id',
    'support_tickets.assigned_to_id',
  ],
  "holds a marker like email-change:<user>, not only a user id": [
    'login_email_codes.user_id',
  ],
  "'' or no employee for a site order": [
    'orders.staff_id',
  ],
  "'' or no employee for a site or Paymob payment": [
    'payments.staff_id',
  ],
  "holds __collection__ for the institute-wide collection target": [
    'sales_targets.staff_id',
  ],
};
const NOT_KEYED = new Map(Object.entries(NOT_KEYED_BY_REASON).flatMap(([why, cols]) => cols.map(col => [col, why])));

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
    for (const r of results) r.leftOnPurpose = NOT_KEYED.get(r.link.split(' ')[0]) || null;
    const open = results.filter(r => !r.leftOnPurpose);
    if (process.argv.includes('--json')) console.log(JSON.stringify(results, null, 1));
    else {
      const bad = open.filter(r => r.orphans || r.empty || !r.typeOk || !r.engineOk);
      console.log(`${results.length} links without a foreign key: ${results.length - open.length} left on purpose, ${open.length - bad.length} clean, ${bad.length} need a look`);
      for (const r of bad) {
        console.log(`${r.link}: ${r.rows} rows, ${r.orphans} orphans, ${r.empty} empty${r.typeOk ? '' : `, TYPE ${r.childType} vs ${r.parentType}`}`
          + `${r.engineOk ? '' : ', NOT INNODB'}${r.nullable ? '' : ', NOT NULL'}${r.samples.length ? ` — ${r.samples.join(', ')}` : ''}`);
      }
      console.log('clean: ' + open.filter(r => !bad.includes(r)).map(r => r.link).join('; '));
      for (const [why, cols] of Object.entries(NOT_KEYED_BY_REASON)) console.log(`left on purpose (${why}): ${cols.join(', ')}`);
    }
    return open.some(r => r.orphans || r.empty || !r.typeOk || !r.engineOk) ? 1 : 0;
  } finally { await conn.end().catch(() => {}); }
}

if (require.main === module) main().then(code => process.exit(code), error => { console.error(error.message); process.exit(2); });
module.exports = { candidates, check, NOT_KEYED };
