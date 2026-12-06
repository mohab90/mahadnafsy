'use strict';

// The same figure on two pages, read the way each page reads it, and whether they agree (6 Dec 2026, L25: «اختبار تطابق ليلي بيقارن نفس الرقم في كل الصفحات ويبعت
// تنبيه»). The review found a dozen figures that one page said one way and another page another way; each was brought to one reading, and this is the guard that tells
// the owner, in the assistant's daily report, the morning two pages part again. Read-only; a pair that cannot be read is reported as not read, never as agreeing.

const { cairoToday } = require('./dates');

const num = value => Number(value) || 0;

/** Each pair: the figure's name, and the two pages' readings of it. Every reader is the page's own builder, so a change on one side is caught. */
const PAIRS = [
  {
    key: 'online_late_egp',
    label: 'فلوس العملاء المتأخرين (28 يوم)',
    a: { where: 'لوحة الإدارة ← المتأخرين', read: async ({ tenantId }) => num((await require('./managementHub').buildSection('late', { tenantId, query: {} }))?.byCurrency?.EGP) },
    b: { where: 'فريق الأونلاين ← عملاء متأخرين', read: async ({ tenantId, today }) => {
      const board = await require('./teamHub').buildTeamHub('online', { tenantId, from: `${today.slice(0, 7)}-01`, to: today, today });
      return num(board?.kpis?.find(k => k.key === 'overdue')?.value);
    } },
    tolerance: 1,
  },
  {
    key: 'certificates_shipping',
    label: 'شهادات في الشحن',
    a: { where: 'الشهادات ← تبويب الشحن', read: async ({ db, tenantId }) => num((await require('./certificateTabs').certificateTabCounts(db, tenantId)).total.shipping) },
    b: { where: 'لوحة الإدارة ← الشهادات', read: async ({ tenantId }) => num((await require('./managementHub').buildSection('certificates', { tenantId, query: {} }))?.pipeline?.find(p => p.key === 'shipping')?.count) },
  },
  {
    key: 'dokki_running_rounds',
    label: 'روندات الدقي الشغالة',
    a: { where: 'فريق وتقارير الدقي', read: async ({ db, tenantId, today }) => num((await require('./teamReports').buildDaqqiTeamReport({ tenantId, from: today, to: today, today }, db)).totals.activeRounds) },
    b: { where: 'إحصائيات الدقي ← التقرير الأسبوعي', read: async ({ db, tenantId, today }) => num((await require('./dokkiWeeklyReport').buildDokkiWeeklyReport(db, { tenantId, branch: 'DAQQI', today })).totals.rounds) },
  },
];

/** [{ key, label, a: { where, value }, b: { where, value }, ok }] — ok is null when a side could not be read. */
async function figureParity(db, { tenantId, today = cairoToday(), pairs = PAIRS } = {}) {
  const context = { db, tenantId, today };
  return Promise.all(pairs.map(async pair => {
    const [a, b] = await Promise.all([pair.a, pair.b].map(side => side.read(context).then(value => ({ where: side.where, value }), error => ({ where: side.where, value: null, error: error.message }))));
    const ok = a.value === null || b.value === null ? null : Math.abs(a.value - b.value) <= (pair.tolerance || 0);
    return { key: pair.key, label: pair.label, a, b, ok };
  }));
}

/** The report's lines: a mismatch named with both pages and both figures; all agreeing, one line. */
function composeParity(rows = []) {
  const fmt = value => (value === null ? 'ماتقريش' : Math.round(value).toLocaleString('en-US'));
  const off = rows.filter(row => row.ok === false);
  const unread = rows.filter(row => row.ok === null);
  const lines = ['', '🔗 *تطابق الأرقام بين الصفحات:*'];
  if (!off.length) lines.push(`✅ ${rows.length - unread.length} من ${rows.length} رقم متطابقين في الصفحات اللي بتعرضهم.`);
  for (const row of off) lines.push(`⚠️ ${row.label}: ${row.a.where} ${fmt(row.a.value)} — ${row.b.where} ${fmt(row.b.value)}`);
  for (const row of unread) lines.push(`• ${row.label}: ماقدرناش نقرا ${row.a.value === null ? row.a.where : row.b.where}`);
  return lines;
}

module.exports = { figureParity, composeParity, PAIRS };
