'use strict';

/**
 * Tells the people about the late instalments of the 28-day rule (lib/installmentLate.js), once a Cairo day:
 *   · each responsible employee (the client's collection officer, else their sales rep) — how many of THEIR clients are late;
 *   · management — how many are late in all, how much they ask for and how many have nobody responsible.
 * One notification per person per day, refreshed if the count changes (a plan listed one by one would write thousands on the first day). The list itself is
 * «المتأخرين في الدفع» on the management page.
 */
const { lateClients, lateFigures, LATE_DAYS } = require('./unpaidClients');
const { cairoToday } = require('./dates');
const { writePeriodNotice } = require('./periodNotice');

const TYPE = 'installment_late';
const TITLE = 'عملاء متأخرين في القسط';
const CURRENCY_AR = { EGP: 'جنيه', SAR: 'ريال', USD: 'دولار' };
const n = value => Number(value).toLocaleString('en-US');

const writeDaily = (db, { today, ...notice }) => writePeriodNotice(db, { ...notice, day: today, type: TYPE, title: TITLE });

/** Writes (or refreshes) today's notifications. Returns the number of late clients. */
async function alertLateInstalments(db, { tenantId, today = cairoToday() }) {
  const { summary } = lateFigures(await lateClients(db, { tenantId, today }), { today, limit: 0 });
  if (!summary.count) return 0;
  for (const owner of summary.owners) {
    await writeDaily(db, {
      tenantId, recipientStaffId: owner.ownerId, today,
      message: `${n(owner.clients)} عميل من عملائك عليهم فلوس ومدفعوش من أكتر من ${LATE_DAYS} يوم — اضغط وشوف القايمة`,
      data: { count: owner.plans, clients: owner.clients, tab: 'management_hub' },
    });
  }
  const money = Object.entries(summary.byCurrency).map(([currency, value]) => `${n(value)} ${CURRENCY_AR[currency] || currency}`).join(' + ');
  await writeDaily(db, {
    tenantId, recipientStaffId: null, today,
    message: `${n(summary.count)} عميل أونلاين عليهم فلوس ومدفعوش من أكتر من ${LATE_DAYS} يوم (${money})${summary.withoutOwner ? ` — ${n(summary.withoutOwner)} منهم من غير مسؤول تحصيل` : ''}`,
    data: { count: summary.count, unassigned: summary.withoutOwner, tab: 'management_hub' },
  });
  return summary.count;
}

module.exports = { alertLateInstalments, TYPE, TITLE };
