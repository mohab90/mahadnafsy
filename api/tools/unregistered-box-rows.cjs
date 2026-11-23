'use strict';
/**
 * Rows in a box that is not a REGISTERED box (23 Nov 2026, the owner: «امسح كل الخزن الموجودة وفقط اتعامل مع الخزن المسجله من السيستم»).
 *
 * The registered boxes are the institute's own list (الإعدادات ← وسائل الدفع), each with the one currency its name says (lib/boxCatalog.js). A payment, a transfer, an expense or a
 * withdrawal saved with a box and currency that match none of them — «فودافون كاش» in riyals, the Saudi box in pounds — is read as «أخرى» and is no box of its own.
 * This tool lists those rows, grouped by the fake box, with counts and sums, and proposes the registered box for each when it is CLEAR: exactly one registered box of the SAME
 * currency that is the same channel. Nothing is ever deleted.
 *
 *   node tools/unregistered-box-rows.cjs [--tenant tenant-default] [--json]     dry run (writes nothing)
 *   node tools/unregistered-box-rows.cjs --apply                                moves only the clear rows (their box name), after writing a JSON backup
 *   node tools/unregistered-box-rows.cjs --undo <backup.json>                   puts every moved row back as it was (only where it still holds the moved value)
 *
 * The rest are listed for the accountant to decide. Needs explicit DB_HOST, DB_PORT, DB_USER, DB_PASSWORD and DB_NAME.
 */

const fs = require('fs');
const path = require('path');
const { CATCH_ALL, buildCatalog, isRegisteredBox } = require('../lib/boxCatalog');
const { canonicalChannel } = require('../lib/paymentChannels');
const { applyAlias } = require('../lib/boxAliases');

const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

// Where a box name and a currency are stored, per table: the column that names the box, and the paid/live filter.
const SOURCES = [
  { table: 'payments', column: 'payment_method', currency: 'currency', amount: 'amount', where: "(status = 'paid' OR status IS NULL) AND deleted_at IS NULL AND payment_method IS NOT NULL AND payment_method <> ''" },
  { table: 'expenses', column: 'box_method', currency: 'currency', amount: 'amount', where: "deleted_at IS NULL AND box_method IS NOT NULL AND box_method <> ''" },
  { table: 'box_withdrawals', column: 'method', currency: 'currency', amount: 'amount', where: 'voided_at IS NULL' },
  { table: 'incoming_transfers', column: 'method', currency: 'currency', amount: 'amount', where: "method IS NOT NULL AND method <> ''" },
];

/** The channel of a box name: its provider, without the account number («فودافون كاش 4645» and «فودافون كاش» are one channel). */
const channelOf = (name, aliases) => applyAlias(canonicalChannel(name), aliases).replace(/\s*\d{3,}.*$/, '').trim();

/** The registered box a row can move to when it is clear: the ONE registered box of the row's currency that is the same channel as its name; otherwise null. */
function clearTarget(method, currency, catalog) {
  const cur = String(currency || 'EGP').toUpperCase();
  const channel = channelOf(method, catalog.aliases);
  if (!channel) return null;
  const same = catalog.entries.filter(entry => !entry.builtin && entry.currency === cur && channelOf(entry.key, catalog.aliases) === channel);
  return same.length === 1 ? same[0].key : null;
}

/**
 * Pure part (unit-tested). `rows`: [{ source, id, method, currency, amount }]. Returns { groups, moves, rest } — every unregistered row grouped by (source, method, currency)
 * with its count and sum and the proposed box; `moves` the clear rows one by one; `rest` the groups with no clear box.
 */
function planRows(listed, rows, aliases = new Map()) {
  const catalog = buildCatalog(listed, aliases);
  const groups = new Map();
  const moves = [];
  if (!catalog.active) return { catalog, groups: [], moves, rest: [] };
  for (const row of rows) {
    const currency = String(row.currency || 'EGP').toUpperCase();
    if (isRegisteredBox(row.method, currency, catalog)) continue;
    const key = `${row.source}|${row.method}|${currency}`;
    if (!groups.has(key)) groups.set(key, { source: row.source, method: row.method, currency, rows: 0, amount: 0, proposal: clearTarget(row.method, currency, catalog) });
    const group = groups.get(key);
    group.rows += 1;
    group.amount = round2(group.amount + Number(row.amount || 0));
    if (group.proposal) moves.push({ source: row.source, id: row.id, column: row.column, from: row.method, to: group.proposal, currency });
  }
  const all = [...groups.values()].sort((a, b) => a.method.localeCompare(b.method, 'ar') || a.currency.localeCompare(b.currency));
  return { catalog, groups: all, moves, rest: all.filter(group => !group.proposal) };
}

async function readRows(db, tenantId) {
  const rows = [];
  for (const source of SOURCES) {
    const [found] = await db.query(
      `SELECT id, ${source.column} AS method, ${source.currency} AS currency, ${source.amount} AS amount FROM ${source.table} WHERE tenant_id = ? AND ${source.where}`, [tenantId]);
    for (const row of found) rows.push({ source: source.table, column: source.column, id: row.id, method: String(row.method), currency: row.currency, amount: row.amount });
  }
  return rows;
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const mysql = require('mysql2/promise');
  const { requireDbEnv } = require('./orphan-row-audit.cjs');
  const { getTenantSetting } = require('../lib/tenantSettings');
  const { loadBoxAliases } = require('../lib/boxAliases');
  const option = name => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : null; };
  const tenantId = option('--tenant') || env.DEFAULT_TENANT_ID || 'tenant-default';
  const db = await mysql.createConnection(requireDbEnv(env));
  try {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    if (argv.includes('--undo')) {
      const file = option('--undo');
      const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
      let restored = 0;
      for (const move of saved.moves) {
        const spec = SOURCES.find(source => source.table === move.source);
        if (!spec) continue;
        const [result] = await db.query(`UPDATE ${spec.table} SET ${spec.column} = ? WHERE id = ? AND tenant_id = ? AND ${spec.column} = ?`, [move.from, move.id, tenantId, move.to]);
        restored += result.affectedRows;
      }
      console.log(`restored ${restored} of ${saved.moves.length} row(s) from ${file}`);
      return { restored };
    }
    const content = await getTenantSetting('content', { tenantId, fallback: {}, db }).catch(() => ({}));
    const listed = String(content?.['finance.payment_methods'] || '').split('||');
    const aliases = await loadBoxAliases(db, tenantId);
    const plan = planRows(listed, await readRows(db, tenantId), aliases);
    if (argv.includes('--json')) console.log(JSON.stringify({ groups: plan.groups, moves: plan.moves.length }, null, 1));
    else {
      console.log(plan.catalog.active ? `registered boxes: ${plan.catalog.entries.map(entry => `${entry.key} (${entry.currency})`).join('، ')}` : 'no registered boxes list: nothing to check against');
      for (const group of plan.groups) {
        console.log(`${group.proposal ? 'CLEAR ' : 'REVIEW'}  ${group.source}  «${group.method}» ${group.currency}  rows=${group.rows} sum=${group.amount}${group.proposal ? `  ->  «${group.proposal}»` : '  ->  for the accountant'}`);
      }
      console.log(`${plan.groups.length} fake box group(s); ${plan.moves.length} clear row(s); ${plan.rest.length} group(s) left for the accountant`);
    }
    if (argv.includes('--apply') && plan.moves.length) {
      const backup = path.join(process.cwd(), `unregistered-box-rows-backup-${stamp}.json`);
      fs.writeFileSync(backup, JSON.stringify({ tenantId, at: stamp, moves: plan.moves }, null, 1));
      console.log(`backup: ${backup}`);
      let moved = 0;
      for (const move of plan.moves) {
        const spec = SOURCES.find(source => source.table === move.source);
        const [result] = await db.query(`UPDATE ${spec.table} SET ${spec.column} = ? WHERE id = ? AND tenant_id = ? AND ${spec.column} = ?`, [move.to, move.id, tenantId, move.from]);
        moved += result.affectedRows;
      }
      console.log(`moved ${moved} row(s); undo with --undo ${backup}`);
      return { moved, backup, plan };
    }
    return { plan };
  } finally { await db.end(); }
}

module.exports = { CATCH_ALL, SOURCES, clearTarget, main, planRows, readRows };

if (require.main === module) main().catch(error => { console.error(error.message); process.exit(2); });
