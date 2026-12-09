// Two leftovers of bugs fixed on 9 Dec 2026 (the accounts review), listed by default and written only with --apply:
//   1. paid payments the books no longer hold: «فك الربط» mirrored every confirmation a payment ever had, so one confirmed three times was reversed twice
//      and reads paid with nothing in the books (pay-1794600725843, 500 EGP). Each gets back one entry like its last confirmation, dated as that one was.
//   2. box names stored with doubled spaces («فودافون كاش  7722»): written with one space, so each box has one name in every list and report.
// Nothing else is touched. A JSON backup of every row it changes goes to /var/backups/mahad-tools first.
//
//   node tools/fix-payment-books-9dec.cjs          # dry run
//   node tools/fix-payment-books-9dec.cjs --apply
require('dotenv').config({ path: '/var/www/mahad-api/.env' });
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const APPLY = process.argv.includes('--apply');
const apiDir = fs.existsSync('/var/www/mahad-api/lib') ? '/var/www/mahad-api' : path.join(__dirname, '..', 'api');
const NET_TYPES = "('payment','payment_unconfirm','payment_void','payment_reversal')";

(async () => {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER,
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  });
  // 1. Paid, not deleted, a positive amount, at least one confirmation posted — and nothing left of it in the books.
  const [lost] = await db.query(
    `SELECT p.id, p.tenant_id, p.amount, p.currency, p.amount_egp, DATE_FORMAT(p.date, '%Y-%m-%d') AS day
       FROM payments p
      WHERE p.deleted_at IS NULL AND p.status = 'paid' AND p.amount > 0
        AND EXISTS (SELECT 1 FROM journal_entries je WHERE je.tenant_id = p.tenant_id AND je.ref_id = p.id AND je.ref_type = 'payment')
        AND NOT EXISTS (SELECT 1 FROM journal_entries je JOIN journal_entry_lines jel ON jel.entry_id = je.id
                         WHERE je.tenant_id = p.tenant_id AND je.ref_id = p.id AND je.ref_type IN ${NET_TYPES}
                         GROUP BY jel.account_code HAVING ABS(SUM(jel.debit) - SUM(jel.credit)) > 0.005)`);
  console.log(`paid payments with nothing left in the books: ${lost.length}`);
  if (lost.length) console.table(lost.map(row => ({ payment: row.id, day: row.day, amount: Number(row.amount), currency: row.currency })));

  // 2. Box names with doubled (or edge) spaces.
  const [spaced] = await db.query(
    `SELECT payment_method AS method, COUNT(*) AS n FROM payments
      WHERE payment_method REGEXP '[[:space:]]{2,}|^[[:space:]]|[[:space:]]$' GROUP BY payment_method`);
  console.log(`\nbox names with extra spaces: ${spaced.length}`);
  if (spaced.length) console.table(spaced.map(row => ({ method: JSON.stringify(row.method), becomes: row.method.replace(/\s+/g, ' ').trim(), payments: Number(row.n) })));

  if (!APPLY || (!lost.length && !spaced.length)) {
    if (lost.length || spaced.length) console.log('\ndry run -- nothing written. re-run with --apply');
    await db.end();
    return;
  }
  const dir = '/var/backups/mahad-tools';
  fs.mkdirSync(dir, { recursive: true });
  const [methodRows] = spaced.length
    ? await db.query('SELECT id, payment_method FROM payments WHERE payment_method IN (?)', [spaced.map(row => row.method)])
    : [[]];
  const backup = `${dir}/fix-payment-books-9dec-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(backup, JSON.stringify({ lost, methodRows }, null, 2));
  console.log('\nbackup written:', backup);

  const { postJournalEntry } = require(path.join(apiDir, 'lib', 'finance.js'));
  for (const pay of lost) {
    const [[last]] = await db.query(
      `SELECT je.id, DATE_FORMAT(je.entry_date, '%Y-%m-%d') AS entry_date, je.branch, je.branch_id FROM journal_entries je
        WHERE je.tenant_id = ? AND je.ref_id = ? AND je.ref_type = 'payment' ORDER BY je.created_at DESC, je.entry_date DESC LIMIT 1`, [pay.tenant_id, pay.id]);
    const [lines] = await db.query('SELECT account_code, account_name, debit, credit FROM journal_entry_lines WHERE entry_id = ?', [last.id]);
    const id = await postJournalEntry('payment', pay.id, last.entry_date, `إعادة قيد دفعة اتعكست مرتين بالغلط ${pay.amount} ${pay.currency || 'EGP'}`,
      lines.map(line => ({ account_code: line.account_code, account_name: line.account_name, debit: Number(line.debit), credit: Number(line.credit) })),
      'fix-payment-books-9dec', db, pay.tenant_id, { branch: last.branch || null, branchId: last.branch_id || null });
    console.log(`reposted ${pay.id}: ${id ? 'ok' : 'REFUSED (closed period?)'}`);
  }
  for (const row of spaced) {
    const [result] = await db.query('UPDATE payments SET payment_method = ? WHERE payment_method = ?', [row.method.replace(/\s+/g, ' ').trim(), row.method]);
    console.log(`renamed ${JSON.stringify(row.method)}: ${result.affectedRows}`);
  }
  await db.end();
})().catch(error => { console.error('ERR', error.message); process.exit(1); });
