'use strict';

// «عاجلة خلال 60 دقيقة» (17 Dec 2026 live test): an express consultation booked on 16 Dec at 16:08 was still «في الانتظار» the next day and nobody was told;
// another, from 26 Oct, sat «مؤكدة» and unfinished where no tab but «الكل» shows it — its session_date is the booking's own time, so «القادمة» (a date from
// today on) dropped it the day after. The only alert was a WhatsApp to the management numbers when it was booked, and WhatsApp was the channel down.
//
// One rule for what an open urgent request is, used by the bookings list (routes/core/staffacct.js) and by the overdue alert below:
//   open     source 'site_express', not completed and not cancelled (pending, confirmed or scheduled), not deleted
//   overdue  open, and booked more than the promised window ago (the site promises «خلال ساعة واحدة»)

const { createNotification } = require('./notification');

const PROMISE_MINUTES = 60;
/** Requests older than this are not announced again by the job: they still show first in «طلبات جديدة», marked late. */
const ALERT_LOOKBACK_DAYS = 7;

/** SQL: an open urgent request (alias c). */
const OPEN_URGENT_SQL = "(c.source='site_express' AND c.status IN ('PENDING','CONFIRMED','SCHEDULED'))";

/** Whether a mapped booking (camelCase, status lower case) is open and past its window. */
function isOverdueUrgent(item, now = Date.now()) {
  if (!item || item.source !== 'site_express') return false;
  if (!['pending', 'confirmed', 'scheduled'].includes(String(item.status || '').toLowerCase())) return false;
  const created = new Date(item.createdAt || item.created_at || 0).getTime();
  return Number.isFinite(created) && created > 0 && now - created > PROMISE_MINUTES * 60 * 1000;
}

/** Minutes past the promise, for the badge and the alert. */
const minutesLate = (createdAt, now = Date.now()) => Math.max(0, Math.round((now - new Date(createdAt).getTime()) / 60000) - PROMISE_MINUTES);

const lateText = minutes => (minutes >= 1440 ? `${Math.floor(minutes / 1440)} يوم` : minutes >= 60 ? `${Math.floor(minutes / 60)} ساعة` : `${minutes} دقيقة`);

/**
 * Every open urgent request past its hour, booked in the last week, raises one notification — once per request, never again: to the consultations desk
 * (type 'consultation': manage_consultations and customer service, lib/notificationAudience.js), and to the administration (type 'alert'), since an
 * urgent client nobody called is the promise on the site broken. Returns the ids announced.
 */
async function alertOverdueUrgentConsultations(db, tenantId, { now = Date.now() } = {}) {
  const [rows] = await db.query(
    `SELECT c.id, c.client_name, c.client_phone, c.status, c.created_at, c.paid_at, c.therapist_id
       FROM consultations c
      WHERE c.tenant_id=? AND c.deleted_at IS NULL AND ${OPEN_URGENT_SQL}
        AND c.created_at < DATE_SUB(NOW(), INTERVAL ${PROMISE_MINUTES} MINUTE)
        AND c.created_at > DATE_SUB(NOW(), INTERVAL ${ALERT_LOOKBACK_DAYS} DAY)
      ORDER BY c.created_at ASC LIMIT 50`,
    [tenantId]);
  const announced = [];
  for (const row of rows) {
    const [[already]] = await db.query(
      `SELECT id FROM notifications WHERE tenant_id=? AND type IN ('consultation','alert') AND data_json LIKE ? LIMIT 1`,
      [tenantId, `%"urgentConsultationId":${JSON.stringify(String(row.id)).replace(/[\\%_]/g, char => `\\${char}`)}%`]);
    if (already) continue;
    const late = lateText(minutesLate(row.created_at, now));
    const who = String(row.client_name || 'عميل').slice(0, 60);
    const status = String(row.status).toUpperCase() === 'PENDING' ? 'لسه «في الانتظار»' : 'مأكدة ولسه متقفلتش';
    const title = `⏰ استشارة عاجلة متأخرة: ${who}`;
    const message = `طلب «عاجلة خلال 60 دقيقة» عدّى ميعاده بـ ${late} — ${status}${row.paid_at ? ' ومدفوعة' : ''}. كلّم العميل${row.client_phone ? ` (${row.client_phone})` : ''} وحدّث الحالة.`;
    const data = { urgentConsultationId: row.id, path: '/dashboard/consultations', pathLabel: 'افتح الاستشارات' };
    await createNotification('consultation', title, message, data, tenantId);
    await createNotification('alert', title, message, data, tenantId);
    announced.push(row.id);
  }
  return announced;
}

module.exports = { PROMISE_MINUTES, OPEN_URGENT_SQL, isOverdueUrgent, minutesLate, alertOverdueUrgentConsultations };
