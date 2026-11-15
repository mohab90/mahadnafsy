'use strict';
// Operation numbers that are on more than one payment of the same institute (15 Nov 2026, the owner: «رقم العملية يتسجل مرة واحدة»).
//
// Numbers are compared the way lib/transactionReference.js compares them (payments.transaction_key, migration 391): spaces, line breaks and case do not tell two numbers apart.
// The column itself is unique to the letter, so what this finds is «AB 12» against «ab12», not two identical strings.
//
// Default: READ-ONLY report, one block per number: every payment carrying it with client, amount, date and status, the earliest first (the original).
//
// --apply  marks the later copies and NEVER deletes or changes money:
//            - a copy that is not money any more (status failed or refunded, or deleted_at set) gets its transaction_id cleared, the old number kept in its note;
//            - a copy that is money (paid or pending) keeps its number, and its note says «رقم العملية مكرر مع دفعة <original>» for the accounts to settle by hand.
//          Running it twice changes nothing the second time. --tenant=<id> limits it to one institute.
//
//   DB_HOST=127.0.0.1 DB_PORT=3306 DB_USER=... DB_PASSWORD=... DB_NAME=... node tools/duplicate-transaction-ids.cjs [--tenant=ID] [--json] [--apply]
//
// Starts only when the DB_* variables are in the environment (no .env is read). Exit code: 0 = no duplicates, 1 = duplicates found, 2 = could not run.

const mysql = require('mysql2/promise');

const MARK = 'رقم العملية مكرر مع دفعة';
const CLEARED = 'رقم العملية القديم';

async function findGroups(conn, { tenantId = null } = {}) {
  const [rows] = await conn.query(
    `SELECT p.id, p.tenant_id, p.transaction_id, p.transaction_key, p.amount, p.currency, p.date, p.status, p.deleted_at, p.note, p.created_at,
            s.name AS client_name, s.client_code
       FROM payments p
       JOIN (SELECT tenant_id, transaction_key FROM payments WHERE transaction_key IS NOT NULL ${tenantId ? 'AND tenant_id = ?' : ''}
              GROUP BY tenant_id, transaction_key HAVING COUNT(*) > 1) d
         ON d.tenant_id = p.tenant_id AND d.transaction_key = p.transaction_key
       LEFT JOIN subscribers s ON s.id = p.subscriber_id AND s.tenant_id = p.tenant_id
      ORDER BY p.tenant_id, p.transaction_key, p.date, p.created_at, p.id`, tenantId ? [tenantId] : []);
  const groups = new Map();
  for (const row of rows) {
    const key = `${row.tenant_id}\u0000${row.transaction_key}`;
    if (!groups.has(key)) groups.set(key, { tenantId: row.tenant_id, key: row.transaction_key, payments: [] });
    groups.get(key).payments.push(row);
  }
  return [...groups.values()];
}

const isMoney = payment => !payment.deleted_at && ['paid', 'pending'].includes(String(payment.status));

/** The change each later copy gets; the first payment of a number is the original and is left alone. */
function plan(groups) {
  const steps = [];
  for (const group of groups) {
    const [original, ...copies] = group.payments;
    for (const copy of copies) {
      if ((copy.note || '').includes(MARK) || (copy.note || '').includes(CLEARED)) continue;
      if (isMoney(copy)) steps.push({ id: copy.id, tenantId: copy.tenant_id, action: 'flag', note: `${MARK} ${original.id}` });
      else steps.push({ id: copy.id, tenantId: copy.tenant_id, action: 'clear', note: `${CLEARED}: ${copy.transaction_id} (اتشال لأنه مكرر مع دفعة ${original.id})` });
    }
  }
  return steps;
}

async function apply(conn, steps) {
  let changed = 0;
  await conn.beginTransaction();
  try {
    for (const step of steps) {
      const clear = step.action === 'clear' ? ', transaction_id = NULL' : '';
      const [result] = await conn.query(
        `UPDATE payments SET note = LEFT(CONCAT_WS(' | ', NULLIF(note, ''), ?), 2000)${clear} WHERE id = ? AND tenant_id = ? AND COALESCE(note, '') NOT LIKE ?`,
        [step.note, step.id, step.tenantId, `%${step.action === 'flag' ? MARK : CLEARED}%`]);
      changed += result.affectedRows;
    }
    await conn.commit();
  } catch (error) { await conn.rollback().catch(() => {}); throw error; }
  return changed;
}

async function main() {
  const need = ['DB_HOST', 'DB_USER', 'DB_NAME'];
  const missing = need.filter(key => !process.env[key]);
  if (missing.length) { console.error(`Set ${missing.join(', ')} in the environment (no .env is read).`); process.exit(2); }
  const tenantArg = process.argv.find(arg => arg.startsWith('--tenant='));
  const tenantId = tenantArg ? tenantArg.slice('--tenant='.length) : null;
  const doApply = process.argv.includes('--apply');
  const conn = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER, password: process.env.DB_PASSWORD || '', database: process.env.DB_NAME,
  });
  try {
    if (!doApply) await conn.query('SET SESSION TRANSACTION READ ONLY');
    const groups = await findGroups(conn, { tenantId });
    if (process.argv.includes('--json')) console.log(JSON.stringify(groups, null, 2));
    else {
      for (const group of groups) {
        console.log(`\n«${group.payments[0].transaction_id}» — ${group.payments.length} payments (tenant ${group.tenantId})`);
        group.payments.forEach((p, index) => console.log(`  ${index === 0 ? 'original' : 'copy    '} ${p.id} | ${p.client_name || '-'} ${p.client_code || ''} | ${p.amount} ${p.currency} | ${String(p.date instanceof Date ? p.date.toISOString() : p.date).slice(0, 10)} | ${p.status}${p.deleted_at ? ' (deleted)' : ''} | written as «${p.transaction_id}»`));
      }
      console.log(`\n${groups.length} number(s) on more than one payment.`);
    }
    if (doApply) {
      const steps = plan(groups);
      console.log(`--apply: ${steps.length} later copies to mark (${steps.filter(s => s.action === 'clear').length} cleared, ${steps.filter(s => s.action === 'flag').length} flagged); nothing is deleted.`);
      console.log(`${await apply(conn, steps)} row(s) changed.`);
    }
    process.exitCode = groups.length ? 1 : 0;
  } finally { await conn.end(); }
}

module.exports = { findGroups, plan, apply, MARK };
if (require.main === module) main().catch(error => { console.error(error.message); process.exit(2); });
