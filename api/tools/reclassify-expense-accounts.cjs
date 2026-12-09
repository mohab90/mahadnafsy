#!/usr/bin/env node
'use strict';
// «أخرى 371K تتصنف» (9 Dec 2026). Until today every expense of a category made in settings — and of OTHER, which the institute renamed «رواتب موظفين» —
// was posted to 5900 «مصروفات أخرى». New expenses now go to the account their category's name says (lib/expenseCategories.js expenseAccountKey). This moves
// the ones already in the books: for each expense still standing whose posted account is not the one it belongs to, one entry «إعادة تصنيف مصروف» on the
// expense's own date — debit the right account, credit the one it sat in — so each month's figures move between expense accounts and no total changes.
// The expenses and the cash are not touched. A later edit or delete of the expense reverses from the account this leaves it in (lib/finance.js).
//
// Run on the server:  node api/tools/reclassify-expense-accounts.cjs [tenant-id]           (dry run: what would move, per account; writes nothing)
//                     node api/tools/reclassify-expense-accounts.cjs [tenant-id] --apply   (saves the list to a JSON file first, then posts the entries)
// An expense whose month is closed in «الفترات المحاسبية» is refused by the books and listed; it stays where it is.
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { pool } = require('../lib/db');
const { postJournalEntry, _expenseAccountCode, journalDate } = require('../lib/finance');
const { loadExpenseCategories } = require('../lib/expenseCategories');

const args = process.argv.slice(2);
const TENANT = args.find(a => !a.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');
const BACKUP_DIR = fs.existsSync('/var/backups/mahad-tools') ? '/var/backups/mahad-tools' : process.cwd();
const round = value => Math.round(value * 100) / 100;

/** The expenses whose net posted amount sits wholly in one account other than their own: [{ id, date, description, amount, from, to }]. */
async function moves(db) {
  const categories = await loadExpenseCategories(TENANT);
  const [rows] = await db.query(
    `SELECT x.id, x.category, x.description, x.date, l.account_code AS code, MAX(l.account_name) AS name, SUM(l.debit - l.credit) AS net
       FROM expenses x
       JOIN journal_entries e ON e.tenant_id = x.tenant_id AND e.ref_id = x.id AND e.ref_type IN ('expense', 'expense_reversal', 'expense_reclass')
       JOIN journal_entry_lines l ON l.entry_id = e.id AND l.account_code <> '1100'
      WHERE x.tenant_id = ? AND x.deleted_at IS NULL
      GROUP BY x.id, l.account_code`, [TENANT]);
  const byExpense = new Map();
  for (const row of rows) {
    if (!byExpense.has(row.id)) byExpense.set(row.id, { row, held: [] });
    if (round(Number(row.net)) !== 0) byExpense.get(row.id).held.push({ code: row.code, name: row.name, net: round(Number(row.net)) });
  }
  const out = [];
  for (const { row, held } of byExpense.values()) {
    if (held.length !== 1 || held[0].net <= 0) continue;
    const [code, name] = _expenseAccountCode(row.category, categories);
    if (code === held[0].code) continue;
    out.push({ id: row.id, date: journalDate(row.date), description: row.description, amount: held[0].net, from: { code: held[0].code, name: held[0].name }, to: { code, name } });
  }
  return out;
}

(async () => {
  const found = await moves(pool);
  const totals = new Map();
  for (const m of found) {
    const key = `${m.from.code} ${m.from.name} → ${m.to.code} ${m.to.name}`;
    totals.set(key, round((totals.get(key) || 0) + m.amount));
  }
  for (const [key, amount] of totals) console.log(`${key}: ${amount.toLocaleString('en-US')} EGP`);
  console.log(`\n${found.length} expenses to move, ${round(found.reduce((s, m) => s + m.amount, 0)).toLocaleString('en-US')} EGP.`);
  if (!APPLY || !found.length) { if (!APPLY) console.log('Dry run: nothing written. Add --apply to post the entries.'); await pool.end(); return; }

  const file = path.join(BACKUP_DIR, `reclassify-expense-accounts-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(file, JSON.stringify({ tenant: TENANT, moves: found }, null, 1));
  console.log(`\nThe list saved to ${file}`);
  let posted = 0; const refused = [];
  for (const m of found) {
    const id = await postJournalEntry('expense_reclass', m.id, m.date, `إعادة تصنيف مصروف — ${m.description || m.id}: من ${m.from.name} إلى ${m.to.name}`, [
      { account_code: m.to.code, account_name: m.to.name, debit: m.amount, credit: 0 },
      { account_code: m.from.code, account_name: m.from.name, debit: 0, credit: m.amount },
    ], 'أداة تصنيف المصروفات', pool, TENANT).catch(error => { refused.push(`${m.id} (${m.date}): ${error.message}`); return null; });
    if (id) posted += 1; else if (!refused.some(line => line.startsWith(m.id))) refused.push(`${m.id} (${m.date}): not posted`);
  }
  console.log(`Posted ${posted} entries.`);
  if (refused.length) console.log(`Left where they are:\n${refused.join('\n')}`);
  await pool.end();
})().catch(async error => { console.error(error); await pool.end().catch(() => {}); process.exit(1); });
