// Orders still shown as paid after their payment was deleted (9 Dec 2026 report, night check 1 and 3). The delete route takes the order with the
// payment now; this lists the ones left from before, and archives them (soft delete) only with --apply. No payment, journal or access is touched.
//
//   node tools/archive-orders-without-money.cjs          # dry run
//   node tools/archive-orders-without-money.cjs --apply
require('dotenv').config({ path: '/var/www/mahad-api/.env' });
const fs = require('fs');
const path = require('path');
const mysql = require('mysql2/promise');

const apiDir = fs.existsSync('/var/www/mahad-api/lib') ? '/var/www/mahad-api' : path.join(__dirname, '..', 'api');
const { ORDER_WITHOUT_MONEY } = require(path.join(apiDir, 'lib', 'orderWithoutMoney.js'));
const APPLY = process.argv.includes('--apply');

(async () => {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: process.env.DB_PORT, user: process.env.DB_USER,
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  });
  const [rows] = await db.query(
    `SELECT o.id, o.tenant_id, o.customer_name, o.item_title, o.amount, o.currency, DATE_FORMAT(o.created_at, '%Y-%m-%d') AS day
       FROM orders o WHERE ${ORDER_WITHOUT_MONEY} ORDER BY o.created_at`);
  console.log(`orders shown as paid whose payment was deleted: ${rows.length}`);
  if (rows.length) console.table(rows.map(r => ({ day: r.day, name: String(r.customer_name || '').slice(0, 28), amount: Number(r.amount), currency: r.currency, order: r.id })));
  if (!rows.length || !APPLY) {
    if (rows.length) console.log('\ndry run -- nothing written. re-run with --apply');
    await db.end();
    return;
  }
  const dir = '/var/backups/mahad-tools'; // outside the release folder: a deploy wipes /var/www/mahad-api
  fs.mkdirSync(dir, { recursive: true });
  const backup = `${dir}/orders-without-money-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(backup, JSON.stringify(rows, null, 2));
  console.log('\nbackup written:', backup);
  const [result] = await db.query('UPDATE orders SET deleted_at = NOW() WHERE deleted_at IS NULL AND id IN (?)', [rows.map(r => r.id)]);
  console.log(`orders archived: ${result.affectedRows}`);
  await db.end();
})().catch(error => { console.error('ERR', error.message); process.exit(1); });
