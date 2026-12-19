'use strict';

// The assistant's daily report (lib/dailyChecks.js), once a Cairo day from 10:00: on the administration's bell, and on WhatsApp to the owner-report numbers saved in
// «تقارير الإدارة ← التقرير اليومي على واتساب» (lib/ownerDailyReport.js) — the owner's own numbers, never a client's. Asked every half hour; the bell row and the outbox's
// dedupe key each hold it to one a day, so a restart sends nothing twice.

const { pool } = require('./db');
const { cairoClock } = require('./dates');
const { toDialable } = require('./phoneNumber');
const { DEFAULT_TENANT } = require('../middleware/tenantContext');
const { dailyChecks, composeDailyChecks } = require('./dailyChecks');

const TITLE = '🤖 تقرير المساعد اليومي';
const SEND_FROM_HOUR = 10;

async function sentToday(db, tenantId, day) {
  const [[row]] = await db.query('SELECT id FROM notifications WHERE tenant_id = ? AND title = ? AND data_json = ? LIMIT 1', [tenantId, TITLE, JSON.stringify({ day })]);
  return Boolean(row);
}

/** Sends today's report if its hour has come and it was not sent. Returns the report, or null when nothing was due. */
async function runDailyChecksIfDue({ logger, tenantId = DEFAULT_TENANT, now = new Date(), force = false, parity = require('./figureParity').figureParity } = {}, db = pool) {
  const clock = cairoClock(now);
  if (!force && clock.minutes < SEND_FROM_HOUR * 60) return null;
  if (!force && await sentToday(db, tenantId, clock.date)) return null;
  const report = await dailyChecks(db, { tenantId, today: clock.date });
  // And whether the figures two pages both show still agree (lib/figureParity.js; 6 Dec 2026, L25). A failure to read them does not hold the report back.
  report.parity = parity ? await parity(db, { tenantId, today: clock.date }).catch(error => { logger?.warn?.('[daily-checks] parity', error.message); return null; }) : null;
  // And who has left on paper but still signs in (lib/staffLeavers.js; 6 Dec 2026, R3).
  report.leavers = await require('./staffLeavers').leaversStillOn(db, { tenantId }).catch(error => { logger?.warn?.('[daily-checks] leavers', error.message); return []; });
  const text = composeDailyChecks(report);
  const { createNotification } = require('./notification');
  const apart = (report.parity || []).filter(row => row.ok === false).length;
  const headline = `${report.problems.length} حجز محتاج مراجعة · أونلاين متأخر (+${report.overdue.online.days || 28} يوم) ${report.overdue.online.count} · الدقي متأخر ${report.overdue.dokki.count}${apart ? ` · ${apart} رقم مش متطابق بين الصفحات` : ''}`;
  await createNotification('system', TITLE, `${headline}\n\n${text}`.slice(0, 3900), { day: clock.date }, tenantId);
  const { phones } = await require('./ownerDailyReport').ownerReportSettings(tenantId, db);
  const outbox = require('./outbox');
  for (const phone of phones) {
    const dialable = toDialable(phone);
    if (!dialable) continue;
    await outbox.enqueue({
      channel: 'whatsapp', recipient: dialable, tenantId,
      dedupeKey: `daily-checks:${clock.date}:${dialable}`, refType: 'daily_checks', refId: clock.date,
      payload: { message: text, category: 'staff_alert' },
    }, db).catch(error => logger?.warn?.('[daily-checks] could not queue WhatsApp', error.message));
  }
  logger?.info?.(`[daily-checks] ${clock.date}: ${headline}`);
  return report;
}

module.exports = { runDailyChecksIfDue, TITLE };
