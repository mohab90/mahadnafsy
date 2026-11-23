#!/usr/bin/env node
'use strict';

/**
 * 23 Nov 2026, the owner: «أي تحويل مكرر بصفر زيادة على اليمين أو الشمال — قديم أو جديد — امسحه، وأقفلها عشان مايتكررش».
 *
 * Two transfers on the ledger are the same one typed twice when their operation numbers are equal once spaces, dashes and the zeros at both ends are taken
 * off (123456 / 0123456 / 1234560 / 01234560; lib/transferReferenceKey.js — a number of fewer than 6 characters left is never matched). This finds each such
 * group, keeps one transfer and removes the rest.
 *
 *   node tools/remove-zero-padded-duplicate-transfers.cjs                       # the groups — nothing is written
 *   node tools/remove-zero-padded-duplicate-transfers.cjs --apply [--backup <file>] [--no-lock]
 *   node tools/remove-zero-padded-duplicate-transfers.cjs --undo <backup file> [--apply]
 *   --tenant <id> (default DEFAULT_TENANT_ID) or --all-tenants
 *
 * Which one is kept: the one a payment, order or remainder hangs on; else the one whose number has no extra zero (the shortest); else the oldest.
 * Never removed: a transfer a payment, an order or a remainder transfer is tied to. A group where two are tied, and a group whose amounts or currencies
 * differ, is listed for the accountant and nothing in it is touched.
 *
 * --apply writes every row it will remove to the backup file FIRST (and refuses to start if it cannot), then deletes each one the way the screen does
 * (the ledger has no deleted_at: a hard delete, the whole row is in the backup) with an audit row (incoming_transfer.deleted), one group per transaction.
 * When no such pair is left it then adds uq_incoming_transfer_zero_key (tenant_id, reference_zero_key), which makes the database refuse the next one on every
 * path (--no-lock skips it). Running it twice changes nothing the second time.
 * --undo puts back every row of the backup that is no longer there (dropping that key first, as the rows it was made to stop would not fit under it).
 * Reads the .env beside the api. Never run on production without the owner.
 */

const fs = require('fs');
const path = require('path');
const { zeroStrippedKeyOf, referenceKeyOf } = require('../lib/transferReferenceKey');

const ACTOR = 'tool:remove-zero-padded-duplicate-transfers';
const LOCK = 'uq_incoming_transfer_zero_key';
const DATE_TYPES = new Set(['date', 'datetime', 'timestamp', 'time']);

const money = value => Number(value || 0).toLocaleString('en-US', { maximumFractionDigits: 2 });
const time = row => Date.parse(String(row.created_at || '').replace(' ', 'T')) || 0;

/**
 * Groups of transfers (one tenant each) that are one number written with extra zeros, each decided: `remove` the ones to delete, or `blocked` with why.
 * Pure: `rows` carry id, tenant_id, reference, amount, currency, created_at, received_on and `tied` (what hangs on the row, or 0).
 */
function planGroups(rows) {
  const groups = new Map();
  for (const row of rows) {
    const key = zeroStrippedKeyOf(row.reference);
    if (!key) continue;
    const id = `${row.tenant_id}\u0000${key}`;
    if (!groups.has(id)) groups.set(id, []);
    groups.get(id).push(row);
  }
  const plan = [];
  for (const [id, members] of groups) {
    if (members.length < 2) continue;
    const group = { key: id.split('\u0000')[1], tenantId: members[0].tenant_id, members, keep: null, remove: [], blocked: null };
    const tied = members.filter(row => Number(row.tied) > 0);
    const sameMoney = members.every(row => Number(row.amount) === Number(members[0].amount) && String(row.currency || 'EGP') === String(members[0].currency || 'EGP'));
    if (!sameMoney) group.blocked = 'different amounts — needs the accountant';
    else if (tied.length > 1) group.blocked = 'two of them are tied to a payment or order — needs the accountant';
    else {
      const order = [...members].sort((a, b) => referenceKeyOf(a.reference).length - referenceKeyOf(b.reference).length || time(a) - time(b) || String(a.id).localeCompare(String(b.id)));
      group.keep = tied[0] || order[0];
      group.remove = members.filter(row => row !== group.keep);
    }
    plan.push(group);
  }
  return plan.sort((a, b) => String(a.key).localeCompare(String(b.key)));
}

const describe = row => [
  `#${row.id}`, `number ${row.reference}`, `${money(row.amount)} ${row.currency || 'EGP'}`, row.method || '—', `date ${String(row.received_on).slice(0, 10)}`,
  `added by ${row.recorded_by_name || '—'}`, Number(row.tied) > 0 ? 'LINKED to a payment/order' : 'not linked',
].join(' | ');

function printPlan(plan) {
  for (const group of plan) {
    console.log(`\ngroup ${group.key} (tenant ${group.tenantId})${group.blocked ? ` — ${group.blocked}` : ''}`);
    for (const row of group.members) console.log(`  ${row === group.keep ? 'KEEP  ' : group.blocked ? 'LEAVE ' : 'REMOVE'} ${describe(row)}`);
  }
}

/** Every transfer of the tenant (or all) with what hangs on it. Only rows that share a zero-stripped key with another matter, so the SQL narrows to them. */
async function loadRows(db, tenant) {
  const where = tenant ? 'WHERE t.tenant_id = ? AND t.reference IS NOT NULL' : 'WHERE t.reference IS NOT NULL';
  const [rows] = await db.query(
    `SELECT t.id, t.tenant_id, t.reference, t.method, t.amount, t.currency, CAST(t.received_on AS CHAR) AS received_on, CAST(t.created_at AS CHAR) AS created_at, t.recorded_by_name,
            (t.payment_id IS NOT NULL)
              + (SELECT COUNT(*) FROM orders o WHERE o.tenant_id = t.tenant_id AND o.linked_transfer_id = t.id)
              + (SELECT COUNT(*) FROM payments p WHERE p.tenant_id = t.tenant_id AND p.linked_transfer_id = t.id)
              + (SELECT COUNT(*) FROM incoming_transfers c WHERE c.tenant_id = t.tenant_id AND c.parent_transfer_id = t.id) AS tied
       FROM incoming_transfers t ${where}`, tenant ? [tenant] : []);
  return rows;
}

/** Every real column (not the generated one) of the ledger, dates read as text so a backup restores them exactly. */
async function realColumns(db) {
  const [cols] = await db.query(
    `SELECT COLUMN_NAME AS name, DATA_TYPE AS type, EXTRA AS extra FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'incoming_transfers' ORDER BY ORDINAL_POSITION`);
  return cols.filter(col => !/GENERATED/i.test(col.extra || ''));
}

async function inTransaction(db, work) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally { conn.release(); }
}

/** The shared pool silently skips DDL (lib/db.js: schema changes are numbered migrations), so the one key this tool adds or drops goes over its own connection. */
async function ddl(sql) {
  const conn = await require('mysql2/promise').createConnection({
    host: process.env.DB_HOST, port: process.env.DB_PORT ? Number(process.env.DB_PORT) : undefined,
    user: process.env.DB_USER, password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  });
  try { await conn.query(sql); } finally { await conn.end(); }
}

async function hasLock(db) {
  const [rows] = await db.query(`SELECT 1 FROM information_schema.statistics WHERE table_schema = DATABASE() AND table_name = 'incoming_transfers' AND index_name = ? LIMIT 1`, [LOCK]);
  return rows.length > 0;
}

async function hasKeyColumn(db) {
  const [rows] = await db.query(`SELECT 1 FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = 'incoming_transfers' AND column_name = 'reference_zero_key' LIMIT 1`);
  return rows.length > 0;
}

/** After the removals: the unique key, when the database has none yet and no pair is left under it. */
async function lockIfClean(db, apply) {
  if (!(await hasKeyColumn(db))) return console.log('\nlock: migration 434 (reference_zero_key) is not applied here — no key added.');
  if (await hasLock(db)) return console.log(`\nlock: ${LOCK} is already on the ledger.`);
  const [left] = await db.query('SELECT tenant_id, reference_zero_key, COUNT(*) AS n FROM incoming_transfers WHERE reference_zero_key IS NOT NULL GROUP BY tenant_id, reference_zero_key HAVING n > 1');
  if (left.length) return console.log(`\nlock: not added — ${left.length} group(s) are still on the ledger (listed above for the accountant). Run again once they are settled.`);
  if (!apply) return console.log(`\nlock: with --apply the key ${LOCK} (tenant_id, reference_zero_key) would be added.`);
  await ddl(`ALTER TABLE incoming_transfers ADD UNIQUE KEY ${LOCK} (tenant_id, reference_zero_key)`);
  console.log(`\nlock: ${LOCK} added — the database now refuses a transfer number that is an existing one with extra zeros.`);
}

async function remove(db, group, row, auditEvent) {
  return inTransaction(db, async conn => {
    const [[now]] = await conn.query(
      `SELECT t.*, (t.payment_id IS NOT NULL)
              + (SELECT COUNT(*) FROM orders o WHERE o.tenant_id = t.tenant_id AND o.linked_transfer_id = t.id)
              + (SELECT COUNT(*) FROM payments p WHERE p.tenant_id = t.tenant_id AND p.linked_transfer_id = t.id)
              + (SELECT COUNT(*) FROM incoming_transfers c WHERE c.tenant_id = t.tenant_id AND c.parent_transfer_id = t.id) AS tied
         FROM incoming_transfers t WHERE t.tenant_id = ? AND t.id = ? FOR UPDATE`, [row.tenant_id, row.id]);
    if (!now) return 'already gone';
    if (Number(now.tied) > 0) return 'became linked meanwhile — left alone';
    await conn.query('DELETE FROM incoming_transfers WHERE tenant_id = ? AND id = ? AND payment_id IS NULL', [row.tenant_id, row.id]);
    await auditEvent({
      action: 'incoming_transfer.deleted', entityType: 'incoming_transfer', entityId: row.id, severity: 'warning', db: conn, req: { tenantId: row.tenant_id },
      metadata: { by: ACTOR, why: 'the same operation number as another transfer, with extra zeros at either end', keptId: group.keep.id, keptReference: group.keep.reference, number: row.reference, amount: Number(row.amount) },
    });
    return null;
  });
}

async function apply(db, { plan, file, lock }) {
  const { writeAuditEvent } = require('../lib/auditTrail');
  const doomed = plan.flatMap(group => group.remove.map(row => ({ group, row })));
  if (doomed.length) {
    const columns = await realColumns(db);
    const select = columns.map(col => (DATE_TYPES.has(col.type) ? `CAST(\`${col.name}\` AS CHAR) AS \`${col.name}\`` : `\`${col.name}\``)).join(', ');
    const [full] = await db.query(`SELECT ${select} FROM incoming_transfers WHERE id IN (?)`, [doomed.map(item => item.row.id)]);
    const byId = new Map(full.map(row => [row.id, row]));
    const backup = {
      tool: ACTOR, takenAt: new Date().toISOString(),
      rows: doomed.map(({ group, row }) => ({ keptId: group.keep.id, row: byId.get(row.id) })),
    };
    try {
      fs.writeFileSync(file, JSON.stringify(backup, null, 1), { flag: 'wx' });
      if (JSON.parse(fs.readFileSync(file, 'utf8')).rows.length !== doomed.length) throw new Error('the backup read back wrong');
    } catch (error) { throw new Error(`cannot write the backup ${file}: ${error.message} — nothing was changed`); }
    console.log(`\nbackup: ${file} (${doomed.length} row(s))`);
  }
  let removed = 0;
  for (const { group, row } of doomed) {
    const why = await remove(db, group, row, writeAuditEvent);
    console.log(`${why ? 'left   ' : 'removed'} #${row.id} number ${row.reference}${why ? ` — ${why}` : ''}`);
    if (!why) removed += 1;
  }
  console.log(`\nremoved ${removed} of ${doomed.length}${doomed.length ? `. To undo: --undo ${file} --apply` : ''}`);
  if (lock) await lockIfClean(db, true);
}

async function undo(db, file, apply) {
  const { writeAuditEvent } = require('../lib/auditTrail');
  const backup = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (backup.tool !== ACTOR || !Array.isArray(backup.rows)) throw new Error('this is not a backup written by remove-zero-padded-duplicate-transfers');
  let restored = 0;
  for (const { row } of backup.rows) {
    const [[there]] = await db.query('SELECT id FROM incoming_transfers WHERE id = ?', [row.id]);
    if (there) { console.log(`left     #${row.id}: already on the ledger`); continue; }
    if (!apply) { console.log(`would restore #${row.id} number ${row.reference}`); restored += 1; continue; }
    if (await hasLock(db)) { await ddl(`ALTER TABLE incoming_transfers DROP INDEX ${LOCK}`); console.log(`dropped ${LOCK} (the restored rows would not fit under it)`); }
    await inTransaction(db, async conn => {
      const names = Object.keys(row);
      await conn.query(`INSERT INTO incoming_transfers (${names.map(name => `\`${name}\``).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, names.map(name => row[name]));
      await writeAuditEvent({ action: 'incoming_transfer.restored', entityType: 'incoming_transfer', entityId: row.id, severity: 'warning', db: conn, req: { tenantId: row.tenant_id }, metadata: { by: ACTOR, number: row.reference } });
    });
    console.log(`restored #${row.id} number ${row.reference}`);
    restored += 1;
  }
  console.log(`\n${apply ? 'restored' : 'would restore'}: ${restored}${apply ? '' : '\n\ndry run -- nothing written. Run again with --apply.'}`);
}

async function main(argv) {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const flag = name => argv.includes(name);
  const valueOf = name => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : null; };
  const { pool } = require('../lib/db');
  try {
    const undoFile = valueOf('--undo');
    if (flag('--undo') && !undoFile) throw new Error('--undo needs the backup file: --undo <backup.json>');
    if (undoFile) return await undo(pool, path.resolve(undoFile), flag('--apply'));

    const tenant = flag('--all-tenants') ? null : (valueOf('--tenant') || process.env.DEFAULT_TENANT_ID || 'tenant-default');
    const plan = planGroups(await loadRows(pool, tenant));
    printPlan(plan);
    const removable = plan.filter(group => !group.blocked);
    const blocked = plan.filter(group => group.blocked);
    console.log(`\n${plan.length} group(s): ${removable.length} to settle (${removable.reduce((sum, group) => sum + group.remove.length, 0)} transfer(s) removed), ${blocked.length} for the accountant`);
    if (!flag('--apply')) {
      if (removable.length) console.log(`\nlock: with --apply, once these are removed and no group is left for the accountant, ${LOCK} (tenant_id, reference_zero_key) is added.`);
      else await lockIfClean(pool, false);
      console.log('\ndry run -- nothing written. Run again with --apply.');
      return;
    }
    const file = path.resolve(valueOf('--backup') || `zero-padded-transfers-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    await apply(pool, { plan: removable, file, lock: !flag('--no-lock') });
  } finally { await pool.end().catch(() => {}); }
}

module.exports = { planGroups };

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
