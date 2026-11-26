#!/usr/bin/env node
'use strict';

/**
 * 25 Nov 2026, the owner: «البنك السعودي» (shown in pounds) is «فودافون كاش 4645». (Not for «خزنة الإداري»: that is a box of its own — the owner, 25 Nov.) A box's name is its line in الإعدادات ← وسائل الدفع
 * (content['finance.payment_methods']); what was typed on the payments, expenses and withdrawals is evidence and is never rewritten. So renaming a box is:
 *
 *   1. the settings list: the old name is replaced by the new one in its place (or just taken out when the new one is already listed);
 *   2. box_aliases: any alias FROM the new name is removed (the new name is the real one — an old merge that pointed «فودافون كاش 4645» at «البنك السعودي» is what showed a
 *      pound box under the bank's name), and the old name becomes an alias of the new one, so every row typed under it is read in the renamed box;
 *   3. the box's opening rows (box_balances) under the old name are moved onto the new one, and the new box's opening is set so its balance is exactly what the two held
 *      before (the old box + the new one, as the boxes screen showed them). Its archive row goes; its history (box_balance_events) stays, and a «merge» event says what was done.
 *
 * The whole of it runs in ONE transaction, and the boxes are read again inside it: the run is refused (rolled back) unless every currency's total over all the boxes is the same
 * after as before — renaming moves money between names, it never makes or loses any. Without --apply the transaction is rolled back after printing what would change.
 *
 *   node tools/rename-box.cjs --from "البنك السعودي" --to "فودافون كاش 4645"                 # dry run: the plan, the boxes before and after, nothing written
 *   node tools/rename-box.cjs --from "البنك السعودي" --to "فودافون كاش 4645" --apply [--backup <file>]
 *   node tools/rename-box.cjs --undo <backup file> [--apply]
 *   --currency EGP|SAR|USD (default EGP: the currency of the box being renamed)   --tenant <id> (default DEFAULT_TENANT_ID)
 *
 * --apply writes the backup (the list as it was, the alias rows, the opening and archive rows of both names) FIRST and refuses to start if it cannot. An audit row
 * (finance.box_renamed) is written with the change (AUDIT_HMAC_SECRET / AUDIT_HMAC_SECRET_FILE as for the API). Reads the .env beside the api. Never run on production without
 * the owner.
 */

const fs = require('fs');
const path = require('path');

const ACTOR = 'tool:rename-box';
const CURRENCIES = ['EGP', 'SAR', 'USD'];
const round2 = value => Math.round((Number(value) || 0) * 100) / 100;
const collapse = value => String(value ?? '').replace(require('../lib/paymentChannels').INVISIBLE, ' ').replace(/\s+/g, ' ').trim();

/** The settings list after the rename: `from` replaced in its place by `to`, or taken out when `to` is listed already. Pure. */
function renamedList(names, from, to) {
  const listed = names.map(collapse).filter(Boolean);
  const hasTo = listed.includes(to);
  const out = [];
  for (const name of listed) {
    if (name === from) { if (!hasTo && !out.includes(to)) out.push(to); continue; }
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

/** Each currency's total over every box (the general adjustment included), from currentBalances' map. */
function totals(balances) {
  const sums = {};
  for (const [key, value] of balances) {
    const currency = key.slice(key.lastIndexOf('|') + 1);
    sums[currency] = round2((sums[currency] || 0) + value.balance);
  }
  return sums;
}

function assertTotalsKept(before, after) {
  const sumsBefore = totals(before);
  const sumsAfter = totals(after);
  const changed = CURRENCIES.filter(cur => Math.abs((sumsBefore[cur] || 0) - (sumsAfter[cur] || 0)) > 0.004);
  if (changed.length) {
    throw new Error(`refused: the total of ${changed.map(cur => `${cur} (${sumsBefore[cur] || 0} → ${sumsAfter[cur] || 0})`).join(', ')} would change — a rename moves money, it never makes or loses it. Nothing was written.`);
  }
}

async function readState(conn, tenantId, from, to) {
  const { getTenantSetting } = require('../lib/tenantSettings');
  const content = await getTenantSetting('content', { tenantId, fallback: {}, db: conn });
  const [aliases] = await conn.query('SELECT alias, target, created_by FROM box_aliases WHERE tenant_id = ? AND (alias IN (?, ?) OR target IN (?, ?))', [tenantId, from, to, from, to]);
  const [openings] = await conn.query('SELECT method, currency, opening_amount, CAST(baseline_at AS CHAR) AS baseline_at, updated_by FROM box_balances WHERE tenant_id = ? AND method IN (?, ?)', [tenantId, from, to]);
  const [archive] = await conn.query('SELECT method, currency, CAST(archived_at AS CHAR) AS archived_at, archived_by FROM box_archive WHERE tenant_id = ? AND method IN (?, ?)', [tenantId, from, to]).catch(() => [[]]);
  return { list: String(content?.['finance.payment_methods'] || ''), content, aliases, openings, archive };
}

/** How many stored rows carry each name: they are not changed, only read through the alias — printed so the owner sees what follows the rename. */
async function usage(conn, tenantId, name) {
  const count = async (sql, params) => Number((await conn.query(sql, params))[0][0].n);
  return {
    payments: await count('SELECT COUNT(*) AS n FROM payments WHERE tenant_id = ? AND payment_method = ? AND deleted_at IS NULL', [tenantId, name]),
    expenses: await count('SELECT COUNT(*) AS n FROM expenses WHERE tenant_id = ? AND box_method = ? AND deleted_at IS NULL', [tenantId, name]),
    withdrawals: await count('SELECT COUNT(*) AS n FROM box_withdrawals WHERE tenant_id = ? AND (method = ? OR to_method = ?)', [tenantId, name, name]),
    transfers: await count('SELECT COUNT(*) AS n FROM incoming_transfers WHERE tenant_id = ? AND method = ?', [tenantId, name]),
  };
}

const showBoxes = (title, boxes) => {
  console.log(`\n${title}`);
  for (const box of boxes) console.log(`  ${box.method} | ${box.currency} | ${box.balance}${box.listed ? '' : ' (not listed)'}`);
};

/**
 * Which change this is. 'unalias' when the old name is a listed box of ANOTHER currency (by its name: «البنك السعودي» is riyals) and an old merge points the new name at
 * it: the pound box was only shown under the riyal box's name. Then the riyal box stays as it is, and only that alias goes (with the pound openings typed under the old name).
 * Otherwise 'rename'.
 */
function modeOf(state, { from, to, currency }) {
  const { currencyOfName } = require('../lib/boxCatalog');
  const listed = state.list.split('||').map(collapse);
  const aliased = state.aliases.some(row => row.alias === to && row.target === from);
  return listed.includes(from) && currencyOfName(from) !== currency && aliased ? 'unalias' : 'rename';
}

/** The rename on `conn` (in its transaction). Returns what was done; throws (so the caller rolls back) when a currency's total would change. */
async function rename(conn, { tenantId, from, to, currency }) {
  const { loadBoxCatalog, keyOf } = require('../lib/boxCatalog');
  const { currentBalances, listBoxes, writeBox, logEvent } = require('../lib/boxBalances');
  const { registerAlias } = require('../lib/boxAliases');
  const { setTenantSetting } = require('../lib/tenantSettings');

  const state = await readState(conn, tenantId, from, to);
  const mode = modeOf(state, { from, to, currency });
  const catalogBefore = await loadBoxCatalog(conn, tenantId);
  const before = await currentBalances(conn, { tenantId, lock: true, catalog: catalogBefore });
  const boxesBefore = (await listBoxes(conn, { tenantId, catalog: catalogBefore })).boxes;
  const oldFrom = keyOf(from, currency, catalogBefore, { stored: true });
  const oldTo = keyOf(to, currency, catalogBefore, { stored: true });
  const want = round2((before.get(oldFrom)?.balance || 0) + (oldFrom === oldTo ? 0 : (before.get(oldTo)?.balance || 0)));

  if (mode === 'unalias') {
    await conn.query('DELETE FROM box_aliases WHERE tenant_id = ? AND alias = ? AND target = ?', [tenantId, to, from]);
    // The pound openings typed under the riyal box's name were the pound box's: they move to its own name (added to one it already has).
    const [rows] = await conn.query('SELECT opening_amount, baseline_at FROM box_balances WHERE tenant_id = ? AND method = ? AND currency = ?', [tenantId, from, currency]);
    if (rows.length) {
      await conn.query(
        `INSERT INTO box_balances (tenant_id, method, currency, opening_amount, baseline_at, updated_by) VALUES (?,?,?,?,?,?)
         ON DUPLICATE KEY UPDATE opening_amount = opening_amount + VALUES(opening_amount), baseline_at = GREATEST(COALESCE(baseline_at, VALUES(baseline_at)), COALESCE(VALUES(baseline_at), baseline_at)), updated_by = VALUES(updated_by)`,
        [tenantId, to, currency, rows[0].opening_amount, rows[0].baseline_at, ACTOR]);
      await conn.query('DELETE FROM box_balances WHERE tenant_id = ? AND method = ? AND currency = ?', [tenantId, from, currency]);
    }
    const catalogAfter = await loadBoxCatalog(conn, tenantId);
    const after = await currentBalances(conn, { tenantId, lock: true, catalog: catalogAfter });
    const newTo = keyOf(to, currency, catalogAfter, { stored: true });
    assertTotalsKept(before, after);
    await logEvent(conn, { tenantId, method: `${from} (${currency}) ← رجعت ${to}`.slice(0, 191), currency, kind: 'merge', before: want, after: after.get(newTo)?.balance ?? 0, note: 'فك دمج قديم: الخزنة رجعت باسمها (tools/rename-box.cjs)', actor: ACTOR });
    return {
      mode, state, list: state.list.split('||').map(collapse).filter(Boolean), oldFrom, oldTo, newTo, want, balance: after.get(newTo)?.balance ?? 0, totals: totals(after),
      boxesBefore, boxesAfter: (await listBoxes(conn, { tenantId, catalog: catalogAfter })).boxes,
    };
  }

  // 1. the list
  const names = state.list.split('||');
  const list = renamedList(names, from, to);
  if (state.list && list.join('||') !== names.map(collapse).filter(Boolean).join('||')) {
    await setTenantSetting('content', { ...state.content, 'finance.payment_methods': list.join('||') }, { tenantId, db: conn, actorId: ACTOR });
  }
  // 2. the aliases: the new name points nowhere; the old one points at it
  await conn.query('DELETE FROM box_aliases WHERE tenant_id = ? AND alias = ?', [tenantId, to]);
  await registerAlias(conn, { tenantId, from, into: to, actor: ACTOR });
  // 3. the openings and the archive row of the old name
  await conn.query('DELETE FROM box_balances WHERE tenant_id = ? AND method = ?', [tenantId, from]);
  await conn.query('DELETE FROM box_archive WHERE tenant_id = ? AND method = ?', [tenantId, from]).catch(() => {});

  const catalogAfter = await loadBoxCatalog(conn, tenantId);
  const newTo = keyOf(to, currency, catalogAfter, { stored: true });
  let after = await currentBalances(conn, { tenantId, lock: true, catalog: catalogAfter });
  const held = after.get(newTo) || { balance: 0, opening: 0 };
  if (Math.abs(held.balance - want) > 0.004) {
    // Written under the new name as typed (it reads as `newTo` — keyOf above), so the backup's rows of the two names are all an undo has to put back.
    const [[own]] = await conn.query('SELECT opening_amount FROM box_balances WHERE tenant_id = ? AND method = ? AND currency = ?', [tenantId, to, currency]);
    await writeBox(conn, { tenantId, method: to, currency, opening: round2(Number(own?.opening_amount || 0) + want - held.balance), baselineNow: false, actor: ACTOR });
    after = await currentBalances(conn, { tenantId, lock: true, catalog: catalogAfter });
  }
  await logEvent(conn, { tenantId, method: `${from} ← اتسمت ${to}`.slice(0, 191), currency, kind: 'merge', before: want, after: after.get(newTo)?.balance ?? 0, note: 'تغيير اسم خزنة (tools/rename-box.cjs)', actor: ACTOR });

  assertTotalsKept(before, after);
  return {
    mode, state, list, oldFrom, oldTo, newTo, want, balance: after.get(newTo)?.balance ?? 0, totals: totals(after),
    boxesBefore, boxesAfter: (await listBoxes(conn, { tenantId, catalog: catalogAfter })).boxes,
  };
}

async function main(argv) {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const flag = name => argv.includes(name);
  const valueOf = name => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : null; };
  const { pool } = require('../lib/db');
  const { writeAuditEvent } = require('../lib/auditTrail');
  const conn = await pool.getConnection();
  try {
    if (flag('--undo')) return await undo(conn, valueOf('--undo'), flag('--apply'), writeAuditEvent);
    const from = collapse(valueOf('--from'));
    const to = collapse(valueOf('--to'));
    const currency = String(valueOf('--currency') || 'EGP').toUpperCase();
    const tenantId = valueOf('--tenant') || process.env.DEFAULT_TENANT_ID || 'tenant-default';
    if (!from || !to || from === to) throw new Error('usage: --from "<old name>" --to "<new name>" [--currency EGP] [--apply]');
    if (!CURRENCIES.includes(currency)) throw new Error('--currency must be EGP, SAR or USD');

    const usageFrom = await usage(conn, tenantId, from);
    const usageTo = await usage(conn, tenantId, to);
    await conn.beginTransaction();
    let result;
    try {
      result = await rename(conn, { tenantId, from, to, currency });
    } catch (error) { await conn.rollback(); throw error; }

    console.log(`tenant ${tenantId}: «${from}» → «${to}» (${currency}) — ${result.mode === 'unalias'
      ? `«${from}» is a listed box of its own currency; only the old merge «${to} → ${from}» is undone, so «${to}» shows under its own name`
      : 'rename'}`);
    console.log(`\nthe list before: ${result.state.list || '(empty — the tenant has no list)'}`);
    console.log(`the list after:  ${result.list.join('||')}`);
    console.log(`\naliases before: ${result.state.aliases.map(row => `${row.alias} → ${row.target}`).join(', ') || 'none'}`);
    console.log(`openings before: ${result.state.openings.map(row => `${row.method}/${row.currency} ${row.opening_amount} since ${row.baseline_at || '—'}`).join(', ') || 'none'}`);
    console.log(`\nrows typed «${from}» (kept as they are, read in «${to}» from now on): ${JSON.stringify(usageFrom)}`);
    console.log(`rows typed «${to}»: ${JSON.stringify(usageTo)}`);
    console.log(`\nthe box was read as «${result.oldFrom}» and «${result.oldTo}»; now «${result.newTo}», balance ${result.balance} (the two held ${result.want} before)`);
    showBoxes('boxes before:', result.boxesBefore);
    showBoxes('boxes after:', result.boxesAfter);
    console.log(`\nevery currency's total is unchanged: ${JSON.stringify(result.totals)}`);

    if (!flag('--apply')) {
      await conn.rollback();
      console.log('\ndry run -- rolled back, nothing written. Run again with --apply.');
      return;
    }
    const file = path.resolve(valueOf('--backup') || `rename-box-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
    try {
      fs.writeFileSync(file, JSON.stringify({ tool: ACTOR, takenAt: new Date().toISOString(), tenantId, from, to, currency, ...result.state, content: undefined }, null, 1), { flag: 'wx' });
      if (JSON.parse(fs.readFileSync(file, 'utf8')).from !== from) throw new Error('the backup read back wrong');
    } catch (error) {
      await conn.rollback();
      throw new Error(`cannot write the backup ${file}: ${error.message} — nothing was changed`);
    }
    await writeAuditEvent({
      action: 'finance.box_renamed', entityType: 'box', entityId: to.slice(0, 100), severity: 'warning', db: conn, req: { tenantId },
      metadata: { by: ACTOR, from, to, currency, listBefore: result.state.list, listAfter: result.list.join('||'), balance: result.balance, backup: path.basename(file) },
    });
    await conn.commit();
    console.log(`\napplied. backup: ${file}\nTo undo: node tools/rename-box.cjs --undo ${file} --apply`);
  } finally {
    conn.release();
    await pool.end().catch(() => {});
  }
}

/** Puts back the list, the alias rows and the opening/archive rows of both names as the backup holds them. */
async function undo(conn, file, apply, writeAuditEvent) {
  if (!file) throw new Error('--undo needs the backup file: --undo <backup.json>');
  const backup = JSON.parse(fs.readFileSync(path.resolve(file), 'utf8'));
  if (backup.tool !== ACTOR) throw new Error('this is not a backup written by rename-box');
  const { tenantId, from, to } = backup;
  const { getTenantSetting, setTenantSetting } = require('../lib/tenantSettings');
  console.log(`undo «${from}» → «${to}» on ${tenantId}: the list back to «${backup.list}», ${backup.aliases.length} alias row(s), ${backup.openings.length} opening row(s), ${backup.archive.length} archive row(s)`);
  if (!apply) return console.log('\ndry run -- nothing written. Run again with --apply.');
  await conn.beginTransaction();
  try {
    const content = await getTenantSetting('content', { tenantId, fallback: {}, db: conn });
    await setTenantSetting('content', { ...content, 'finance.payment_methods': backup.list }, { tenantId, db: conn, actorId: ACTOR });
    await conn.query('DELETE FROM box_aliases WHERE tenant_id = ? AND (alias IN (?, ?) OR target IN (?, ?))', [tenantId, from, to, from, to]);
    for (const row of backup.aliases) await conn.query('INSERT INTO box_aliases (tenant_id, alias, target, created_by) VALUES (?,?,?,?)', [tenantId, row.alias, row.target, row.created_by]);
    await conn.query('DELETE FROM box_balances WHERE tenant_id = ? AND method IN (?, ?)', [tenantId, from, to]);
    for (const row of backup.openings) {
      await conn.query('INSERT INTO box_balances (tenant_id, method, currency, opening_amount, baseline_at, updated_by) VALUES (?,?,?,?,?,?)',
        [tenantId, row.method, row.currency, row.opening_amount, row.baseline_at, row.updated_by]);
    }
    for (const row of backup.archive) {
      await conn.query('INSERT IGNORE INTO box_archive (tenant_id, method, currency, archived_at, archived_by) VALUES (?,?,?,?,?)', [tenantId, row.method, row.currency, row.archived_at, row.archived_by]);
    }
    await writeAuditEvent({ action: 'finance.box_rename_undone', entityType: 'box', entityId: to.slice(0, 100), severity: 'warning', db: conn, req: { tenantId }, metadata: { by: ACTOR, from, to } });
    await conn.commit();
    console.log('undone.');
  } catch (error) { await conn.rollback(); throw error; }
}

module.exports = { renamedList, rename };

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
