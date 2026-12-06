'use strict';

// A member of staff whose offboarding names a last working day that has passed, while their account is still open (6 Dec 2026, R3: a resignation with 30/11 as the
// last day, 0 of 5 steps done, the account active with 251 open leads and still on the sales ranking). Completing the offboarding is what closes the account and hands
// the work back (routes/hr/offboarding.js); until HR does it, the leaver gets no new leads, and the daily report names them every morning.

const { sqlCairoToday } = require('./dates');

/** For a query over `staff s`: not someone whose last working day has passed on an offboarding still open. */
const NOT_A_LEAVER_SQL = `NOT EXISTS (SELECT 1 FROM staff_offboarding lv WHERE lv.tenant_id=s.tenant_id AND lv.staff_id=s.id AND lv.status='in_progress'
                                   AND lv.last_working_day IS NOT NULL AND lv.last_working_day < ${sqlCairoToday()})`;

/** [{ id, name, lastDay, leads, clients }] — leavers whose account is still open, with the work still filed on them. */
async function leaversStillOn(db, { tenantId }) {
  const terminal = require('./leadStatuses').TERMINAL_LIST;
  const [rows] = await db.query(
    `SELECT s.id, s.name, DATE_FORMAT(MAX(o.last_working_day), '%Y-%m-%d') AS lastDay,
            (SELECT COUNT(*) FROM leads l WHERE l.tenant_id=s.tenant_id AND l.hidden=0 AND l.assigned_sales_id=s.id AND COALESCE(l.status,'') NOT IN (?)) AS leads,
            (SELECT COUNT(*) FROM subscribers c WHERE c.tenant_id=s.tenant_id AND c.deleted_at IS NULL AND (c.assigned_cs_id=s.id OR c.assigned_sales_id=s.id)) AS clients
       FROM staff s
       JOIN staff_offboarding o ON o.tenant_id=s.tenant_id AND o.staff_id=s.id AND o.status='in_progress'
                               AND o.last_working_day IS NOT NULL AND o.last_working_day < ${sqlCairoToday()}
      WHERE s.tenant_id=? AND s.is_active=1 AND s.deleted_at IS NULL
      GROUP BY s.id, s.name ORDER BY lastDay`,
    [terminal, tenantId]
  );
  return rows.map(row => ({ id: row.id, name: row.name, lastDay: row.lastDay, leads: Number(row.leads) || 0, clients: Number(row.clients) || 0 }));
}

function composeLeavers(rows = []) {
  if (!rows.length) return [];
  const lines = ['', `🚪 *${rows.length} موظف آخر يوم ليه عدّى ولسه حسابه شغال* (كمّلوا إنهاء الخدمة من الموارد البشرية):`];
  for (const row of rows) lines.push(`• ${row.name}: آخر يوم ${row.lastDay} — عليه ${row.leads} ليد مفتوح و${row.clients} عميل`);
  return lines;
}

module.exports = { NOT_A_LEAVER_SQL, leaversStillOn, composeLeavers };
