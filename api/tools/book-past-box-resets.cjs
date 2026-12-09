// «تصفير» of the boxes before a reset wrote its entry (9 Dec 2026). On 28 Oct 2026 thirteen boxes were set to zero — 1,428,163 EGP the owner says was
// wrong money to begin with («كانت فلوس غلط اصلا وعملنا تصفير للخزن») — on the boxes only, so «نقدية وبنوك» (1100) in the books stayed 1.43 million above them.
// A reset now books itself (lib/boxBalances.js postResetEntry: 1100 against «فروق تصفير الخزن» 3900). This books the old ones the same way, each on the day
// it was made (today, when that month is closed), once: an event that already has its entry (ref_type box_reset, ref_id = the event's id) is skipped.
//
//   node tools/book-past-box-resets.cjs            # dry run: the resets with no entry, and the total
//   node tools/book-past-box-resets.cjs --apply    # a JSON list of them to /var/backups/mahad-tools first, then the entries
'use strict';
const fs = require('fs');
const path = require('path');

const APPLY = process.argv.includes('--apply');
const TENANT = process.argv.find(arg => arg.startsWith('tenant-')) || 'tenant-default';
const apiDir = fs.existsSync('/var/www/mahad-api/lib') ? '/var/www/mahad-api' : path.join(__dirname, '..');
const { pool } = require(path.join(apiDir, 'lib', 'db'));
const finance = require(path.join(apiDir, 'lib', 'finance'));
const { closedPeriodFor } = require(path.join(apiDir, 'lib', 'periodLock'));
const { dateOnlyInTimeZone } = require(path.join(apiDir, 'lib', 'dates'));

const round2 = n => Math.round((Number(n) || 0) * 100) / 100;

(async () => {
  const [events] = await pool.query(
    `SELECT e.id, e.method, e.currency, e.balance_before AS before_, DATE_FORMAT(e.created_at, '%Y-%m-%d') AS day, e.note
       FROM box_balance_events e
      WHERE e.tenant_id = ? AND e.kind = 'reset' AND e.balance_before <> 0
        AND NOT EXISTS (SELECT 1 FROM journal_entries je WHERE je.tenant_id = e.tenant_id AND je.ref_type = 'box_reset' AND je.ref_id = e.id)
      ORDER BY e.created_at`, [TENANT]);
  const total = {};
  for (const event of events) total[event.currency] = round2((total[event.currency] || 0) + Number(event.before_));
  console.log(`resets with no entry in the books: ${events.length}`, JSON.stringify(total));
  for (const event of events) console.log(`  ${event.day}  ${event.method}  ${Number(event.before_)} ${event.currency}`);
  if (!APPLY || !events.length) {
    if (events.length) console.log('\ndry run -- nothing written. re-run with --apply');
    return;
  }
  const dir = '/var/backups/mahad-tools';
  fs.mkdirSync(dir, { recursive: true });
  const backup = `${dir}/book-past-box-resets-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
  fs.writeFileSync(backup, JSON.stringify(events, null, 2));
  console.log('\nbackup written:', backup);
  for (const event of events) {
    const amount = Number(event.before_);
    const egp = round2(await finance.toEgp(Math.abs(amount), event.currency, TENANT));
    if (!egp) { console.log(`skipped ${event.id}: no pound value`); continue; }
    const day = (await closedPeriodFor(event.day, pool, TENANT)) ? dateOnlyInTimeZone() : event.day;
    const out = amount > 0;
    const id = await finance.postJournalEntry('box_reset', event.id, day, `تصفير ${event.method} (28 أكتوبر — فلوس غلط اتصفرت، المالك 9 ديسمبر)`, [
      { account_code: '3900', account_name: 'فروق تصفير الخزن', debit: out ? egp : 0, credit: out ? 0 : egp },
      { account_code: '1100', account_name: 'نقدية وبنوك', debit: out ? 0 : egp, credit: out ? egp : 0 },
    ], 'book-past-box-resets', pool, TENANT);
    console.log(`${event.method}: ${id ? `booked ${egp} on ${day}` : 'REFUSED'}`);
  }
})().catch(error => { console.error('ERR', error.message); process.exitCode = 1; }).finally(() => pool.end());
