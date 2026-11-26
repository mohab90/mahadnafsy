'use strict';

// «شهادات الروند» (23 Nov 2026, the owner): every client of a Dokki round with the state of his institute certificate, and the round's issued certificates
// as one printable document. The money rule is the one lib/dokkiCertificateRequests.js already holds (80% of the agreed course price); nothing here adds a rule.
//
//   ISSUED         the client has an active certificate (asked for by the branch, or from his own account) — it can be viewed and printed
//   REQUESTED      the branch asked for it and the digital certificate is not there (customer service is working it)
//   ELIGIBLE       paid 80% or more and no certificate yet — the branch may ask for it
//   NOT_ELIGIBLE   paid less: the reason says what is left

const { loadRound, roundClients, REQUEST_SHARE, STATUS_AR } = require('./dokkiCertificateRequests');
const { trackOfCourseMap } = require('./trackCertificates');
const { CERTIFICATE_FROM, CERTIFICATE_LIVE, CERTIFICATE_SELECT, certificateFacts } = require('./certificateRender');

const CURRENCY_AR = Object.freeze({ EGP: 'ج.م', SAR: 'ر.س', USD: 'دولار' });
const money = value => Number(value || 0).toLocaleString('ar-EG-u-nu-latn');

/** The Arabic line that says why a client is in his state. */
function reasonOf(client, certificate) {
  if (certificate) return certificate.missing.length ? `ناقص في بيانات الشهادة: ${certificate.missing.join('، ')}` : '';
  if (client.requestStatus) return 'اتطلبت وخدمة العملاء بتجهزها';
  const unit = CURRENCY_AR[client.currency] || client.currency || '';
  if (client.eligible) return `دفع ${Math.round(client.share * 100)}% من ${money(client.price)} ${unit} — يقدر يطلب الشهادة`;
  if (!(client.price > 0)) return 'سعر الكورس المتفق عليه مش متسجّل للعميل';
  return `لسه عليه ${money(client.left)} ${unit} — لازم يدفع ${Math.round(REQUEST_SHARE * 100)}% (${money(client.price)} ${unit}) على الأقل`;
}

/** The certificate rows (with everything a page is written from) of these clients, for this course or the track they hold it through. */
async function certificateRows(db, { tenantId, subscriberIds, courseIds }) {
  if (!subscriberIds.length || !courseIds.length) return [];
  const [rows] = await db.query(
    `SELECT ${CERTIFICATE_SELECT} ${CERTIFICATE_FROM}
      WHERE cc.tenant_id=? AND cc.subscriber_id IN (?) AND cc.course_id IN (?) AND ${CERTIFICATE_LIVE}
      ORDER BY cc.completed_at DESC`, [tenantId, subscriberIds, courseIds]);
  return rows;
}

/** One certificate row per client: the one for the course the client is on (the track's when he holds it through a track). */
const rowsByClient = (rows, clients, courseId) => {
  const byKey = new Map();
  for (const row of rows) { const key = `${row.subscriber_id}|${row.course_id}`; if (!byKey.has(key)) byKey.set(key, row); }
  return new Map(clients.map(client => [client.subscriberId, byKey.get(`${client.subscriberId}|${client.trackId || courseId}`) || null]));
};

/** The round's clients with their certificate state, counted over every client of the round. */
async function roundCertificates(db, { tenantId, roundId }) {
  const { round, clients } = await roundClients(db, { tenantId, roundId });
  const [[course]] = await db.query('SELECT COALESCE(NULLIF(title_ar, \'\'), title) AS title FROM courses WHERE id=? AND tenant_id=? LIMIT 1', [round.courseId, tenantId]);
  const rows = await certificateRows(db, {
    tenantId, subscriberIds: clients.map(client => client.subscriberId), courseIds: [...new Set([round.courseId, ...clients.map(client => client.trackId).filter(Boolean)])],
  });
  const own = rowsByClient(rows, clients, round.courseId);
  const summary = { total: clients.length, issued: 0, ready: 0, requested: 0, eligible: 0, notEligible: 0 };
  const list = clients.map(client => {
    const row = own.get(client.subscriberId);
    const facts = row ? certificateFacts(row) : null;
    const certificate = row ? { code: row.certificate_code, issuedAt: row.completed_at, ready: facts.missing.length === 0, missing: facts.missing } : null;
    const state = certificate ? 'ISSUED' : client.requestStatus ? 'REQUESTED' : client.eligible ? 'ELIGIBLE' : 'NOT_ELIGIBLE';
    if (state === 'ISSUED') { summary.issued += 1; if (certificate.ready) summary.ready += 1; } else if (state === 'REQUESTED') summary.requested += 1; else if (state === 'ELIGIBLE') summary.eligible += 1; else summary.notEligible += 1;
    return {
      subscriberId: client.subscriberId, name: client.name, phone: client.phone, clientCode: client.clientCode, attendedLectures: client.attendedLectures,
      nameEn: client.nameEn || null, nameEnSource: client.nameEnSource || null,
      paid: client.paid, price: client.price, left: client.left, share: client.share, currency: client.currency, trackId: client.trackId,
      state, reason: reasonOf(client, certificate), requestStatus: client.requestStatus === 'TRACK_ISSUED' ? null : client.requestStatus,
      requestStatusAr: STATUS_AR[client.requestStatus] || null, certificate,
    };
  });
  return { round: { ...round, courseTitle: course?.title || '' }, summary, clients: list };
}

/** The round's issued certificates, as the rows a page is written from (one per client, in the clients' order). */
async function issuedCertificateRows(db, { tenantId, roundId }) {
  const round = await loadRound(db, { tenantId, roundId });
  const [attendees] = await db.query(
    `SELECT a.subscriber_id FROM daqqi_attendees a JOIN subscribers s ON s.id=a.subscriber_id AND s.tenant_id=a.tenant_id AND s.deleted_at IS NULL
      WHERE a.tenant_id=? AND a.round_id=? ORDER BY s.name`, [tenantId, roundId]);
  const subscriberIds = attendees.map(row => row.subscriber_id);
  const trackOf = await trackOfCourseMap(db, { tenantId, subscriberIds });
  const clients = subscriberIds.map(subscriberId => ({ subscriberId, trackId: trackOf.get(`${subscriberId}|${round.course_id}`) || null }));
  const rows = await certificateRows(db, { tenantId, subscriberIds, courseIds: [...new Set([round.course_id, ...clients.map(client => client.trackId).filter(Boolean)])] });
  const own = rowsByClient(rows, clients, round.course_id);
  return { round: { id: round.id, code: round.code, courseId: round.course_id }, rows: clients.map(client => own.get(client.subscriberId)).filter(Boolean) };
}

module.exports = { issuedCertificateRows, reasonOf, roundCertificates };
