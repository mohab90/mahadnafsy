'use strict';
// Certificates issued with nothing or only part paid: READ-ONLY (dry by default; there is nothing to apply).
//
// 14 Nov 2026, the owner: «ازاي في شهادات مرفوعة ومش مدفوع منها أي جزء؟». A certificate request is moved on (issued, at the branch, shipped, delivered) only once it is
// paid in full (routes/certificates.js), and an institute certificate is added by hand only for a client who paid something (routes/instituteCertificates.js, since this
// date) — but rows made before those rules, imported from a sheet, or left standing when their payment was voided or refunded are still there. This lists them:
//
//   request_nothing_paid   a certificate request past payment (PAID … RETURNED) with nothing paid on it
//   request_part_paid      a certificate request past payment that holds less than its price
//   request_payment_gone   a certificate request that says it is paid but whose payments were all voided, refunded or are still waiting for confirmation
//   institute_unpaid       an institute certificate (the course completion) whose client paid nothing on the course or its track, and has no «مدفوع قبل السيستم»
//
// It only ever sends SELECT / SET SESSION TRANSACTION READ ONLY (assertReadOnly from tools/orphan-row-audit.cjs). It reads the .env that sits beside it (api/.env) when
// DB_* is not already in the environment — run it on the server.
//
//   node tools/certificates-unpaid-audit.cjs [--json] [--tenant <id>] [--limit 500]
//
// Exit code: 0 = nothing wrong, 1 = rows listed, 2 = could not run.

const path = require('node:path');
const { assertReadOnly, requireDbEnv } = require('./orphan-row-audit.cjs');

const PAST_PAYMENT = "('PAID','IN_PROGRESS','NOT_SENT','ISSUED','SHIPPED','AT_BRANCH','DELIVERED','RETURNED')";

function queries(tenant, limit) {
  const params = tenant ? [tenant] : [];
  const scope = tenant ? 'AND cr.tenant_id = ?' : '';
  const cut = `LIMIT ${Number(limit) || 500}`;
  const requestCols = `cr.tenant_id, cr.id AS request_id, s.name AS client, s.client_code, cr.type, cr.status, cr.price, cr.paid_amount, cr.currency, cr.requested_at, cr.issued_at,
                   (SELECT COUNT(*) FROM payments p WHERE p.certificate_request_id = cr.id AND p.tenant_id = cr.tenant_id) AS payment_rows,
                   (SELECT COALESCE(SUM(p.amount), 0) FROM payments p WHERE p.certificate_request_id = cr.id AND p.tenant_id = cr.tenant_id AND p.status = 'paid' AND p.deleted_at IS NULL) AS standing_paid`;
  const from = 'FROM certificate_requests cr LEFT JOIN subscribers s ON s.id = cr.subscriber_id AND s.tenant_id = cr.tenant_id';
  return {
    request_nothing_paid: {
      sql: `SELECT ${requestCols} ${from} WHERE cr.status IN ${PAST_PAYMENT} AND COALESCE(cr.paid_amount, 0) <= 0 ${scope} ORDER BY cr.requested_at DESC ${cut}`, params,
    },
    request_part_paid: {
      sql: `SELECT ${requestCols}, ROUND(cr.price - cr.paid_amount, 2) AS remaining ${from}
             WHERE cr.status IN ${PAST_PAYMENT} AND cr.price > 0 AND cr.paid_amount > 0 AND cr.paid_amount < cr.price - 0.009 ${scope} ORDER BY cr.requested_at DESC ${cut}`, params,
    },
    request_payment_gone: {
      sql: `SELECT ${requestCols} ${from}
             WHERE cr.status IN ${PAST_PAYMENT} AND COALESCE(cr.paid_amount, 0) > 0 ${scope}
               AND EXISTS (SELECT 1 FROM payments p WHERE p.certificate_request_id = cr.id AND p.tenant_id = cr.tenant_id)
               AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.certificate_request_id = cr.id AND p.tenant_id = cr.tenant_id AND p.status = 'paid' AND p.deleted_at IS NULL)
             ORDER BY cr.requested_at DESC ${cut}`, params,
    },
    institute_unpaid: {
      sql: `SELECT cc.tenant_id, cc.id AS completion_id, cc.certificate_code, cc.completed_at, cc.delivery_status, s.name AS client, s.client_code, cc.course_id
              FROM course_completions cc
              JOIN subscribers s ON s.id = cc.subscriber_id AND s.tenant_id = cc.tenant_id AND s.deleted_at IS NULL
             WHERE cc.status = 'active' AND cc.deleted_at IS NULL ${tenant ? 'AND cc.tenant_id = ?' : ''}
               AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.tenant_id = cc.tenant_id AND p.subscriber_id = cc.subscriber_id AND p.status = 'paid' AND p.deleted_at IS NULL AND p.amount > 0
                                  AND COALESCE(p.payment_type, '') IN ('', 'COURSE', 'BUNDLE', 'OTHER') AND (p.course_id = cc.course_id OR p.bundle_id = cc.course_id
                                       OR p.bundle_id IN (SELECT bc.bundle_id FROM bundle_courses bc WHERE bc.tenant_id = cc.tenant_id AND bc.course_id = cc.course_id)))
               AND NOT EXISTS (SELECT 1 FROM client_item_money m WHERE m.tenant_id = cc.tenant_id AND m.subscriber_id = cc.subscriber_id AND m.prior_paid > 0
                                  AND (m.item_key = cc.course_id OR m.item_key = CONCAT('bundle:', cc.course_id)
                                       OR m.item_key IN (SELECT CONCAT('bundle:', bc.bundle_id) FROM bundle_courses bc WHERE bc.tenant_id = cc.tenant_id AND bc.course_id = cc.course_id)))
             ORDER BY cc.completed_at DESC ${cut}`, params,
    },
  };
}

function summarize(found) {
  return Object.fromEntries(Object.entries(found).map(([cause, rows]) => [cause, rows.length]));
}

function parseArgs(argv) {
  const out = { json: false, tenant: null, limit: 500 };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--json') out.json = true;
    else if (argv[i] === '--tenant') out.tenant = String(argv[++i] || '');
    else if (argv[i] === '--limit') out.limit = Math.max(1, parseInt(argv[++i], 10) || 500);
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
    console.error(`[certificates-unpaid-audit] ${conf.user}@${conf.host}:${conf.port}/${conf.database} - SELECT only`);
    const all = queries(args.tenant, args.limit);
    for (const key of Object.keys(all)) {
      const [rows] = await conn.query(assertReadOnly(all[key].sql), all[key].params);
      found[key] = rows;
    }
  } finally {
    await conn.end().catch(() => {});
  }
  const summary = summarize(found);
  if (args.json) console.log(JSON.stringify({ summary, ...found }, null, 2));
  else {
    for (const [key, rows] of Object.entries(found)) {
      console.log(`\n== ${key}: ${rows.length} ==`);
      for (const row of rows) console.log(line(row));
    }
    console.log(`\n${JSON.stringify(summary)}`);
  }
  return Object.values(found).some(rows => rows.length) ? 1 : 0;
}

module.exports = { queries, summarize, parseArgs };

if (require.main === module) {
  main().then(code => process.exit(code), (e) => { console.error('[certificates-unpaid-audit] failed:', e.message); process.exit(2); });
}
