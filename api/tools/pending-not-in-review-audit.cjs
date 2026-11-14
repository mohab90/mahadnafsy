'use strict';
// Waiting-but-not-in-the-review-queue audit: READ-ONLY (dry by default; there is nothing to apply).
//
// 14 Nov 2026, the owner: «في الطلبات والمدفوعات دفعات كتير بتظهر إنها منتظرة التأكيد وللأسف مش ظاهرة أصلًا في قيد المراجعة».
//
// The review queue is the Orders & payments «قيد المراجعة» tab (routes/orders-page.js): every pending order, and every pending payment of more than zero, plus the
// new clients a collection officer sent (GET /api/admin/subscriber-requests) and the receipts waiting on their order (GET /api/admin/payment-proofs). This lists the
// rows that are WAITING somewhere — a counter, a client's page, the receipts list — yet are in none of those, grouped by the cause:
//
//   zero_amount            a payment waiting with no amount (the reconciliation stubs): counted as «waiting» by the alerts, listed by no queue, and it cannot be confirmed
//   no_method              a payment waiting with no box named: it is listed, but approving it asks for the method first
//   proof_order_not_pending a receipt still PENDING whose order is deleted, missing, paid or failed: the receipts list shows it, nothing can approve it (409)
//   proof_without_client   a receipt still PENDING whose client row is gone: approving it fails on the client join
//   client_removed         a payment waiting for a client who was removed or lives in another institute: no client page lists it
//   no_branch              a payment waiting with no known branch (none, or the «other» bucket): only an all-branch reviewer sees it, never a branch manager
//   request_unseen         a new client waiting for review for more than two days (customer service could not open that queue before 14 Nov 2026)
//
// It only ever sends SELECT / SET SESSION TRANSACTION READ ONLY (assertReadOnly from tools/orphan-row-audit.cjs). It reads the .env that sits beside it (api/.env) when
// DB_* is not already in the environment — run it on the server, where that file is the live one.
//
//   node tools/pending-not-in-review-audit.cjs [--json] [--tenant <id>] [--limit 200]
//
// Exit code: 0 = nothing hidden, 1 = rows listed, 2 = could not run.

const path = require('node:path');
const { assertReadOnly, requireDbEnv } = require('./orphan-row-audit.cjs');

const client = 'LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id';

function queries(tenant, limit) {
  const pay = tenant ? 'AND p.tenant_id = ?' : '';
  const params = tenant ? [tenant] : [];
  const waiting = `p.deleted_at IS NULL AND p.status = 'pending' ${pay}`;
  const cut = `LIMIT ${Number(limit) || 200}`;
  const payCols = 'p.tenant_id, p.id AS payment_id, s.name AS client, s.client_code, p.amount, p.currency, p.payment_method, p.branch_id, p.date, p.created_at, p.staff_name';
  return {
    zero_amount: {
      sql: `SELECT ${payCols} FROM payments p ${client} WHERE ${waiting} AND (p.amount IS NULL OR p.amount <= 0) ORDER BY p.created_at DESC ${cut}`, params,
    },
    no_method: {
      sql: `SELECT ${payCols} FROM payments p ${client} WHERE ${waiting} AND p.amount > 0 AND (p.payment_method IS NULL OR TRIM(p.payment_method) = '') ORDER BY p.created_at DESC ${cut}`, params,
    },
    proof_order_not_pending: {
      sql: `SELECT pp.tenant_id, pp.id AS proof_id, pp.order_id, pp.amount, pp.currency, pp.submitted_at,
                   CASE WHEN o.id IS NULL THEN 'missing' WHEN o.deleted_at IS NOT NULL THEN 'deleted' ELSE LOWER(o.status) END AS order_state
              FROM payment_proofs pp
              LEFT JOIN orders o ON o.id = pp.order_id AND o.tenant_id = pp.tenant_id
             WHERE pp.status = 'PENDING' ${tenant ? 'AND pp.tenant_id = ?' : ''}
               AND (o.id IS NULL OR o.deleted_at IS NOT NULL OR UPPER(o.status) <> 'PENDING')
             ORDER BY pp.submitted_at DESC ${cut}`, params,
    },
    proof_without_client: {
      sql: `SELECT pp.tenant_id, pp.id AS proof_id, pp.order_id, pp.amount, pp.currency, pp.submitted_at
              FROM payment_proofs pp
              LEFT JOIN subscribers s ON s.id = pp.subscriber_id AND s.tenant_id = pp.tenant_id
             WHERE pp.status = 'PENDING' ${tenant ? 'AND pp.tenant_id = ?' : ''} AND s.id IS NULL
             ORDER BY pp.submitted_at DESC ${cut}`, params,
    },
    client_removed: {
      sql: `SELECT ${payCols}, CASE WHEN s.id IS NULL THEN 'no client row' ELSE 'client removed' END AS client_state
              FROM payments p ${client} WHERE ${waiting} AND p.amount > 0 AND (s.id IS NULL OR s.deleted_at IS NOT NULL) ORDER BY p.created_at DESC ${cut}`, params,
    },
    no_branch: {
      sql: `SELECT ${payCols} FROM payments p ${client}
             WHERE ${waiting} AND p.amount > 0 AND (p.branch_id IS NULL OR p.branch_id = '' OR p.branch_id = 'branch-other' OR p.branch_id NOT IN ('branch-online-egypt', 'branch-online-saudi', 'branch-online-abroad', 'branch-daqqi', 'branch-tagamoa'))
             ORDER BY p.created_at DESC ${cut}`, params,
    },
    request_unseen: {
      sql: `SELECT r.tenant_id, r.id AS request_id, r.name, r.phone, r.amount, r.currency, r.requested_by_name, r.created_at
              FROM subscriber_requests r
             WHERE r.status = 'pending' AND r.created_at < DATE_SUB(NOW(), INTERVAL 2 DAY) ${tenant ? 'AND r.tenant_id = ?' : ''}
             ORDER BY r.created_at ASC ${cut}`, params,
    },
  };
}

function summarize(found) {
  return Object.fromEntries(Object.entries(found).map(([cause, rows]) => [cause, rows.length]));
}

function parseArgs(argv) {
  const out = { json: false, tenant: null, limit: 200 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') out.json = true;
    else if (argv[i] === '--tenant') out.tenant = String(argv[++i] || '');
    else if (argv[i] === '--limit') out.limit = Math.max(1, parseInt(argv[++i], 10) || 200);
    else throw new Error(`unknown argument: ${argv[i]}`);
  }
  return out;
}

const day = value => (value instanceof Date ? value.toISOString().slice(0, 10) : String(value || '').slice(0, 10));
const line = row => Object.entries(row).filter(([key]) => key !== 'tenant_id')
  .map(([key, value]) => `${key}=${value instanceof Date ? day(value) : (value ?? '-')}`).join('  ');

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (!process.env.DB_HOST) require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  let conf;
  try { conf = requireDbEnv(process.env); } catch (e) { console.error(e.message); return 2; }
  const mysql = require('mysql2/promise');
  const conn = await mysql.createConnection({ ...conf, connectTimeout: 20000 });
  const found = {};
  try {
    await conn.query(assertReadOnly('SET SESSION TRANSACTION READ ONLY'));
    console.error(`[pending-not-in-review-audit] ${conf.user}@${conf.host}:${conf.port}/${conf.database} - SELECT only`);
    const all = queries(args.tenant, args.limit);
    for (const cause of Object.keys(all)) {
      const [rows] = await conn.query(assertReadOnly(all[cause].sql), all[cause].params);
      found[cause] = rows;
    }
  } finally {
    await conn.end().catch(() => {});
  }
  const summary = summarize(found);
  if (args.json) console.log(JSON.stringify({ summary, ...found }, null, 2));
  else {
    for (const [cause, rows] of Object.entries(found)) {
      console.log(`\n== ${cause}: ${rows.length} ==`);
      for (const row of rows) console.log(line(row));
    }
    console.log(`\n${JSON.stringify(summary)}`);
  }
  return Object.values(found).some(rows => rows.length) ? 1 : 0;
}

module.exports = { queries, summarize, parseArgs };

if (require.main === module) {
  main().then(code => process.exit(code), (e) => { console.error('[pending-not-in-review-audit] failed:', e.message); process.exit(2); });
}
