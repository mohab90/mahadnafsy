'use strict';

// «شهادات المعهد للدقي» (15 Nov 2026, the owner): the Dokki branch asks customer service for the institute certificates of a group of its clients.
//
//   - The branch picks a round and sees its clients with what each paid of the course's agreed price (lib/agreedPrice.js: course money only — never a certificate, a carnet or a
//     book — plus «مدفوع قبل السيستم»). A client who paid at least 80% can be selected; the others are shown with what is paid and what is left, and the server refuses them.
//   - One request holds the clients picked. The digital certificate of each is issued when the request is made (lib/courseCompletion.js), so customer service has something to
//     print; it then moves RECEIVED → PRINTED → SHIPPED (to the branch) → DELIVERED (at the branch), each step dated and signed.
//   - A Dokki client's institute certificate is issued by no other path: lib/instituteCertificates.js skips them in its sweep and the desk's «add» asks for this request first.
//     A client asking for it from their own account on the site (routes/certificates.js POST /api/me/certificate-request) is not affected.

const { uuidv4 } = require('./id');
const { agreedPrices } = require('./agreedPrice');
const { loadItemMoney } = require('./itemMoney');
const { completeCourse } = require('./courseCompletion');
const { insertNotification } = require('./notification');
const { trackOfCourseMap } = require('./trackCertificates');
const { checkEnglishName } = require('./bookingIdentity');
const { setClientEnglishName } = require('./clientEnglishName');
const { nameSource } = require('./englishNameAuto');
const { ymd } = require('./helpers');
const { setItemDates } = require('./certificateData');

const DOKKI_BRANCH_ID = 'branch-daqqi';
const REQUEST_SHARE = 0.8;
const STEPS = Object.freeze(['RECEIVED', 'PRINTED', 'SHIPPED', 'DELIVERED']);
const STATUS_AR = Object.freeze({ RECEIVED: 'اتستلمت', PRINTED: 'اتطبعت', SHIPPED: 'اتشحنت للفرع', DELIVERED: 'اتسلمت في الفرع' });
// What the printed copy's own delivery stage (course_completions.delivery_status) becomes at each step.
const DELIVERY_OF = Object.freeze({ PRINTED: 'PRINTED', SHIPPED: 'SHIPPED', DELIVERED: 'AT_BRANCH' });
const round2 = value => Math.round((Number(value) || 0) * 100) / 100;
const fail = (message, code, statusCode = 409) => Object.assign(new Error(message), { statusCode, code });

/**
 * What each client paid of the round's course — or of the track he holds it through (the track has one certificate) — against the price agreed for it:
 * Map<subscriberId, { paid, price, left, share, currency, eligible }>. Course money only (never a certificate, a carnet or a book) plus «مدفوع قبل السيستم»;
 * a fixed number of queries whatever the number of clients (one per client made a round of 110 take two seconds).
 */
async function clientsFigures(db, { tenantId, courseId, clients }) {
  const out = new Map();
  if (!clients.length) return out;
  const ids = clients.map(client => client.subscriberId);
  const items = new Map(clients.map(client => [client.subscriberId, client.trackId ? { bundleId: client.trackId, key: `bundle:${client.trackId}` } : { courseId, key: String(courseId) }]));
  const trackClients = clients.filter(client => client.trackId);
  const [courseRows] = await db.query(
    `SELECT subscriber_id, currency, SUM(amount) AS paid FROM payments
      WHERE tenant_id=? AND subscriber_id IN (?) AND status='paid' AND deleted_at IS NULL AND course_id=? AND bundle_id IS NULL
        AND COALESCE(payment_type, '') IN ('', 'COURSE', 'OTHER')
      GROUP BY subscriber_id, currency ORDER BY paid DESC`, [tenantId, ids, courseId]);
  const [trackRows] = trackClients.length ? await db.query(
    `SELECT subscriber_id, bundle_id, currency, SUM(amount) AS paid FROM payments
      WHERE tenant_id=? AND subscriber_id IN (?) AND bundle_id IN (?) AND status='paid' AND deleted_at IS NULL
        AND COALESCE(payment_type, '') IN ('', 'COURSE', 'BUNDLE', 'OTHER')
      GROUP BY subscriber_id, bundle_id, currency ORDER BY paid DESC`, [tenantId, trackClients.map(client => client.subscriberId), [...new Set(trackClients.map(client => client.trackId))]]) : [[]];
  // The currency a client paid most in is the one the figures are in (the first row of each, as the rows come biggest first).
  const topPaid = new Map();
  for (const row of courseRows) if (!items.get(row.subscriber_id)?.bundleId && !topPaid.has(row.subscriber_id)) topPaid.set(row.subscriber_id, row);
  for (const row of trackRows) if (items.get(row.subscriber_id)?.bundleId === row.bundle_id && !topPaid.has(row.subscriber_id)) topPaid.set(row.subscriber_id, row);
  const money = await loadItemMoney(db, { tenantId, subscriberIds: ids });
  const currencyOf = client => topPaid.get(client.subscriberId)?.currency || 'EGP';
  const prices = await agreedPrices(db, { tenantId, items: clients.map(client => ({ subscriberId: client.subscriberId, courseId: client.trackId ? null : courseId, bundleId: client.trackId || null, currency: currencyOf(client) })) });
  clients.forEach((client, index) => {
    const prior = Number(money.get(client.subscriberId)?.priorPaid[items.get(client.subscriberId).key]) || 0;
    const paid = round2((Number(topPaid.get(client.subscriberId)?.paid) || 0) + prior);
    const price = round2(prices[index]);
    const share = price > 0 ? paid / price : 0;
    out.set(client.subscriberId, { paid, price, left: Math.max(0, round2(price - paid)), share: Math.round(share * 1000) / 1000, currency: currencyOf(client), eligible: price > 0 && paid + 0.005 >= price * REQUEST_SHARE });
  });
  return out;
}

async function loadRound(db, { tenantId, roundId }) {
  const [[round]] = await db.query('SELECT id, code, course_id, branch, start_date FROM daqqi_rounds WHERE id=? AND tenant_id=? LIMIT 1', [roundId, tenantId]);
  if (!round) throw fail('الروند مش موجود', 'ROUND_NOT_FOUND', 404);
  if (String(round.branch || '').toUpperCase() !== 'DAQQI') throw fail('الروند ده مش بتاع فرع الدقي', 'ROUND_NOT_DOKKI', 403);
  return round;
}

/** The round's clients with their figures and any request they are already in: what the branch picks from. */
async function roundClients(db, { tenantId, roundId }) {
  const round = await loadRound(db, { tenantId, roundId });
  const [attendees] = await db.query(
    `SELECT a.subscriber_id, s.name, s.phone, s.client_code, s.name_en, s.name_en_source, s.name_en_auto, a.attended_lectures FROM daqqi_attendees a
       JOIN subscribers s ON s.id=a.subscriber_id AND s.tenant_id=a.tenant_id AND s.deleted_at IS NULL
      WHERE a.tenant_id=? AND a.round_id=? ORDER BY s.name`, [tenantId, roundId]);
  const [requested] = await db.query(
    `SELECT i.subscriber_id, r.status FROM dokki_certificate_request_items i JOIN dokki_certificate_requests r ON r.id=i.request_id AND r.tenant_id=i.tenant_id
      WHERE i.tenant_id=? AND i.course_id=?`, [tenantId, round.course_id]);
  const requestOf = new Map(requested.map(row => [row.subscriber_id, row.status]));
  // 19 Nov 2026: a client who booked a track gets the track's one certificate — measured on the track's money, and asked for once whatever round of it.
  // Only this round's clients are looked up: the whole tenant's track holdings were read for every round opened.
  const trackOf = await trackOfCourseMap(db, { tenantId, subscriberIds: attendees.map(row => row.subscriber_id) });
  const trackIds = [...new Set(trackOf.values())];
  const [trackCertificates] = trackIds.length
    ? await db.query("SELECT subscriber_id, course_id FROM course_completions WHERE tenant_id=? AND course_id IN (?) AND subscriber_id IN (?) AND status='active' AND deleted_at IS NULL", [tenantId, trackIds, attendees.map(row => row.subscriber_id)])
    : [[]];
  const trackDone = new Set(trackCertificates.map(row => `${row.subscriber_id}|${row.course_id}`));
  const held = attendees.map(row => ({ subscriberId: row.subscriber_id, trackId: trackOf.get(`${row.subscriber_id}|${round.course_id}`) || null }));
  const figures = await clientsFigures(db, { tenantId, courseId: round.course_id, clients: held });
  const clients = attendees.map((row, index) => {
    const { trackId } = held[index];
    return {
      subscriberId: row.subscriber_id, name: row.name, phone: row.phone, clientCode: row.client_code || null, attendedLectures: Number(row.attended_lectures) || 0, ...figures.get(row.subscriber_id), trackId,
      // The English name on the client's file, when it is one a certificate can print, and where it came from (25 Nov 2026).
      nameEn: englishOnFile(row), nameEnSource: englishOnFile(row) ? nameSource({ nameEn: row.name_en, nameEnSource: row.name_en_source, nameEnAuto: row.name_en_auto }) : null,
      requestStatus: requestOf.get(row.subscriber_id) || (trackId && trackDone.has(`${row.subscriber_id}|${trackId}`) ? 'TRACK_ISSUED' : null),
    };
  });
  // The round's start is offered as the course's first day; the branch gives the last when it asks.
  return { round: { id: round.id, code: round.code, courseId: round.course_id, startDate: ymd(round.start_date) || null }, clients };
}

/** The file's English name when a certificate can print it (Latin letters, two words at least), else null. */
function englishOnFile(row) {
  const checked = checkEnglishName(row.name_en);
  return checked.ok && checked.value && checked.value.includes(' ') ? checked.value : null;
}

/**
 * «لما موظف الدقي يرفع عملاء يتعملهم شهادات معهد اكد عليه انه يملي اسماءهم بالانجليزي» (25 Nov 2026): every client asked for carries the English name the
 * certificate prints — typed now by the branch (names[subscriberId]), or already on the file and typed by a person (a name the system translated must be confirmed:
 * the screen offers it filled in). Returns the names typed now, or throws with every client that lacks one, each by name.
 */
function englishNamesForRequest(picked, names) {
  const typed = new Map();
  const missing = [];
  for (const client of picked) {
    const raw = String(names?.[client.subscriberId] ?? '').replace(/\s+/g, ' ').trim();
    if (raw) {
      const checked = checkEnglishName(raw);
      if (checked.ok && checked.value && checked.value.includes(' ')) { typed.set(client.subscriberId, checked.value); continue; }
      missing.push({ subscriberId: client.subscriberId, name: client.name, error: checked.ok ? 'اكتب الاسم بالإنجليزي كامل (اسمين على الأقل)' : checked.error });
      continue;
    }
    if (client.nameEn && client.nameEnSource !== 'auto') continue;
    missing.push({ subscriberId: client.subscriberId, name: client.name, error: client.nameEn ? 'الاسم ده ترجمة تلقائية — راجعه وأكّده' : 'الاسم بالإنجليزي ناقص' });
  }
  if (missing.length) {
    throw Object.assign(fail(`اكتب اسم كل عميل بالإنجليزي زي ما هيتطبع على الشهادة (اسمين على الأقل) — ناقص: ${missing.map(item => item.name).join('، ')}`, 'ENGLISH_NAMES_REQUIRED', 400), { missing });
  }
  return typed;
}

/**
 * The dates the course ran, which the certificates print («بداية ونهاية الكورس», 28 Nov 2026). Both or neither; a day that is a date, the end not before the start.
 * @returns {{start: string, end: string}|null}
 */
function courseDates(startDate, endDate) {
  const start = String(startDate || '').trim();
  const end = String(endDate || '').trim();
  if (!start && !end) return null;
  const real = value => /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));
  if (!real(start) || !real(end)) throw fail('اكتب تاريخ بداية الكورس ونهايته (الاتنين مع بعض)', 'COURSE_DATES_INVALID', 400);
  if (end < start) throw fail('نهاية الكورس قبل بدايته', 'COURSE_DATES_ORDER', 400);
  return { start, end };
}

/** Makes the request inside the caller's transaction: checks every client on the server, issues their digital certificates, tells customer service. */
async function createRequest(db, { tenantId, roundId, subscriberIds, actor, names = {}, startDate = null, endDate = null }) {
  const ids = [...new Set((subscriberIds || []).map(String).filter(Boolean))];
  if (!ids.length || ids.length > 200) throw fail('اختار عميل واحد على الأقل (لحد 200)', 'CLIENTS_REQUIRED', 400);
  const dates = courseDates(startDate, endDate);
  const round = await loadRound(db, { tenantId, roundId });
  const { clients } = await roundClients(db, { tenantId, roundId });
  const byId = new Map(clients.map(client => [client.subscriberId, client]));
  for (const id of ids) {
    const client = byId.get(id);
    if (!client) throw fail('العميل ده مش في الروند', 'CLIENT_NOT_IN_ROUND', 400);
    if (!client.eligible) throw fail(`${client.name}: دفع ${client.paid} من ${client.price} — لازم 80% على الأقل`, 'CLIENT_NOT_ELIGIBLE');
    if (client.requestStatus) throw fail(client.requestStatus === 'TRACK_ISSUED' ? `${client.name}: حاجز مسار وشهادة المسار طلعت قبل كده` : `${client.name}: شهادته اتطلبت قبل كده`, 'ALREADY_REQUESTED');
  }
  const typedNames = englishNamesForRequest(ids.map(id => byId.get(id)), names);
  // The names the branch typed are the clients' own from now on — every certificate of theirs prints them (lib/clientEnglishName.js).
  for (const [subscriberId, nameEn] of typedNames) await setClientEnglishName(db, { tenantId, subscriberId, nameEn });
  const id = uuidv4();
  await db.query(
    `INSERT INTO dokki_certificate_requests (id, tenant_id, branch_id, round_id, round_code, course_id, requested_by, requested_by_name) VALUES (?,?,?,?,?,?,?,?)`,
    [id, tenantId, DOKKI_BRANCH_ID, round.id, round.code, round.course_id, actor.id || null, String(actor.name || '').slice(0, 255) || null]);
  for (const subscriberId of ids) {
    const client = byId.get(subscriberId);
    const completed = await completeCourse({
      tenantId, subscriberId, courseId: round.course_id, bundleId: client.trackId || null, actor: actor.name || 'فرع الدقي', requireFullProgress: false, requireEnrollment: false, sendEmail: false, requirePayment: false,
      reason: `شهادة المعهد${client.trackId ? ' للمسار' : ''} — طلب فرع الدقي (دفع ${Math.round(client.share * 100)}%)`,
    }, db);
    // The dates the branch typed are the client's for that course (or the track it holds it through), in the one place every certificate, list and page reads them
    // (lib/certificateData.js; 13 Dec 2026, the owner: «خليه مكان واحد فقط هو في قسم الدقي»). Not a second copy on the printed certificate.
    if (dates) await setItemDates(db, { tenantId, subscriberId, itemId: client.trackId || round.course_id, start: dates.start, end: dates.end, actor: actor.name || 'فرع الدقي' });
    await db.query(
      'INSERT INTO dokki_certificate_request_items (id, tenant_id, request_id, subscriber_id, course_id, paid_amount, price, completion_id) VALUES (?,?,?,?,?,?,?,?)',
      [uuidv4(), tenantId, id, subscriberId, round.course_id, client.paid, client.price, completed.id || null]);
  }
  await insertNotification(db, 'certificate', 'طلب شهادات معهد من الدقي', `${ids.length} شهادة — روند ${round.code} — من ${actor.name || 'فرع الدقي'}`, { requestId: id, tab: 'certificates', branch: 'DAQQI' }, tenantId, null);
  return { id, count: ids.length };
}

/** The requests with their clients; `branchOnly` limits them to the Dokki branch's own view. */
async function listRequests(db, { tenantId, status = null, roundId = null }) {
  const [requests] = await db.query(
    `SELECT r.*, c.title AS course_title FROM dokki_certificate_requests r LEFT JOIN courses c ON c.id=r.course_id AND c.tenant_id=r.tenant_id
      WHERE r.tenant_id=? AND r.branch_id=?${status ? ' AND r.status=?' : ''}${roundId ? ' AND r.round_id=?' : ''} ORDER BY r.requested_at DESC LIMIT 300`,
    [tenantId, DOKKI_BRANCH_ID, ...(status ? [status] : []), ...(roundId ? [roundId] : [])]);
  if (!requests.length) return [];
  const [items] = await db.query(
    `SELECT i.request_id, i.subscriber_id, i.paid_amount, i.price, s.name, s.client_code FROM dokki_certificate_request_items i
       LEFT JOIN subscribers s ON s.id=i.subscriber_id AND s.tenant_id=i.tenant_id WHERE i.tenant_id=? AND i.request_id IN (?)`, [tenantId, requests.map(row => row.id)]);
  return requests.map(row => ({
    id: row.id, roundId: row.round_id, roundCode: row.round_code, courseId: row.course_id, courseTitle: row.course_title || '', status: row.status, statusAr: STATUS_AR[row.status],
    requestedBy: row.requested_by_name, requestedAt: row.requested_at, printedAt: row.printed_at, printedBy: row.printed_by, shippedAt: row.shipped_at, shippedBy: row.shipped_by,
    deliveredAt: row.delivered_at, deliveredBy: row.delivered_by,
    clients: items.filter(item => item.request_id === row.id).map(item => ({ subscriberId: item.subscriber_id, name: item.name, clientCode: item.client_code, paid: Number(item.paid_amount), price: Number(item.price) })),
  }));
}

/** Customer service moves a request one step forward (never back, never skipping). */
async function advanceRequest(db, { tenantId, id, to, actor }) {
  const [[request]] = await db.query('SELECT id, status FROM dokki_certificate_requests WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE', [id, tenantId]);
  if (!request) throw fail('الطلب مش موجود', 'REQUEST_NOT_FOUND', 404);
  if (STEPS.indexOf(to) !== STEPS.indexOf(request.status) + 1 || STEPS.indexOf(to) < 1) throw fail(`الطلب ${STATUS_AR[request.status]} — الخطوة اللي بعدها بس`, 'BAD_STEP');
  const column = { PRINTED: 'printed', SHIPPED: 'shipped', DELIVERED: 'delivered' }[to];
  await db.query(`UPDATE dokki_certificate_requests SET status=?, ${column}_at=NOW(), ${column}_by=? WHERE id=? AND tenant_id=?`, [to, String(actor || '').slice(0, 255), id, tenantId]);
  await db.query(
    `UPDATE course_completions SET delivery_status=? WHERE tenant_id=? AND id IN (SELECT completion_id FROM dokki_certificate_request_items WHERE tenant_id=? AND request_id=? AND completion_id IS NOT NULL)`,
    [DELIVERY_OF[to], tenantId, tenantId, id]);
  return { id, status: to };
}

/** True when this client's institute certificate for the course was asked for by the branch (the one path a Dokki client's certificate is issued by). */
async function wasRequestedByBranch(db, { tenantId, subscriberId, courseId }) {
  const [[row]] = await db.query('SELECT 1 AS ok FROM dokki_certificate_request_items WHERE tenant_id=? AND subscriber_id=? AND course_id=? LIMIT 1', [tenantId, subscriberId, courseId]);
  return Boolean(row);
}

module.exports = { courseDates, englishNamesForRequest, DOKKI_BRANCH_ID, REQUEST_SHARE, STATUS_AR, STEPS, advanceRequest, createRequest, listRequests, loadRound, roundClients, wasRequestedByBranch };
