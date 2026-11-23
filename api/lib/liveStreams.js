'use strict';

/**
 * «لما نضيف محاضرة لايف علي السيستم مع دكتور لازم يروحله اشعار ويروح لكل العملاء
 * اللى مشتركه في نفس الكورس اشعار ان في لايف قريب بتاريخ كذا مع دكتور كذا ,, بس
 * شرط ان العملاء دول خلصوا فلوسهم او 90 % وشرط انهم محضروش اللايف قبل كدا» (8 Oct 2026).
 *
 * The audience of a live is the clients of the courses it targets who have paid
 * 90% of the course (lib/coursePaid.js — the certificate's rule) and did not join
 * a live of that course before. Each gets a WhatsApp message with their own link:
 * it records that they joined (live_stream_attendance) and opens the stream, so
 * «حضر قبل كده» is known for a Dokki client with no account on the site too.
 */

const { createHash, createHmac } = require('crypto');
const outbox = require('./outbox');
const { insertNotification } = require('./notification');
const { hasPaidForCourse } = require('./coursePaid');
const { uuidv4 } = require('./id');
const { ITEM_PAYMENT_SQL } = require('./agreedPrice');
const { readSenders, senderFor } = require('./paymentConfirmedWhatsApp');
const { composeFor, firstName } = require('./autoMessages');

const SITE = () => String(process.env.CLIENT_URL || 'https://mahadnafsy.com').replace(/\/+$/, '');
const secret = () => process.env.JWT_SECRET || process.env.AUTH_SECRET || 'mahad-live';
const tryJson = (value, fallback) => { try { return JSON.parse(value || ''); } catch { return fallback; } };

/** A client's own link to a live: who joined is known without an account. */
function joinToken(streamId, subscriberId) {
  return createHmac('sha256', secret()).update(`${streamId}.${subscriberId}`).digest('hex').slice(0, 32);
}
const joinLink = (streamId, subscriberId) =>
  `${SITE()}/api/live/${encodeURIComponent(streamId)}/join?s=${encodeURIComponent(subscriberId)}&t=${joinToken(streamId, subscriberId)}`;
const validJoin = (streamId, subscriberId, token) => {
  const expected = joinToken(streamId, subscriberId);
  const a = createHash('sha256').update(String(token || '')).digest();
  const b = createHash('sha256').update(expected).digest();
  return a.equals(b);
};

const courseIdsOf = stream => (String(stream.visibility || '').toUpperCase() === 'COURSE_SUBSCRIBERS'
  ? tryJson(stream.target_course_ids_json, []).map(String).filter(Boolean)
  : []);

/** The clients a live is for, and why the others were left out. */
async function audienceOf(db, tenantId, stream) {
  const courseIds = courseIdsOf(stream);
  if (!courseIds.length) return { clients: [], unpaid: 0, attended: 0, courseIds };
  const marks = courseIds.map(() => '?').join(',');
  // Everyone who holds the course: its own money, a track that holds it, an
  // enrolment, or a seat in a Dokki round of it.
  const [rows] = await db.query(
    `SELECT DISTINCT s.id, s.name, s.phone, s.email, s.branch, x.course_id FROM (
        SELECT p.subscriber_id, p.course_id FROM payments p
         WHERE p.tenant_id=? AND p.status='paid' AND p.deleted_at IS NULL AND ${ITEM_PAYMENT_SQL} AND p.course_id IN (${marks})
        UNION SELECT p.subscriber_id, bc.course_id FROM payments p
          JOIN bundle_courses bc ON bc.bundle_id=p.bundle_id AND bc.tenant_id=p.tenant_id
         WHERE p.tenant_id=? AND p.status='paid' AND p.deleted_at IS NULL AND ${ITEM_PAYMENT_SQL} AND bc.course_id IN (${marks})
        UNION SELECT e.subscriber_id, e.course_id FROM enrollments e
         WHERE e.tenant_id=? AND e.status='active' AND e.course_id IN (${marks})
        UNION SELECT da.subscriber_id, dr.course_id FROM daqqi_attendees da
          JOIN daqqi_rounds dr ON dr.id=da.round_id AND dr.tenant_id=da.tenant_id
         WHERE da.tenant_id=? AND dr.course_id IN (${marks})
      ) x
      JOIN subscribers s ON s.id=x.subscriber_id AND s.tenant_id=? AND s.deleted_at IS NULL`,
    [tenantId, ...courseIds, tenantId, ...courseIds, tenantId, ...courseIds, tenantId, ...courseIds, tenantId]);
  // Who joined a live of any of these courses before (another live than this one).
  const [joined] = await db.query(
    `SELECT DISTINCT a.subscriber_id, ls.target_course_ids_json FROM live_stream_attendance a
       JOIN live_streams ls ON ls.id=a.stream_id AND ls.tenant_id=a.tenant_id
      WHERE a.tenant_id=? AND a.stream_id<>?`, [tenantId, stream.id]);
  const attendedCourse = new Set();
  for (const row of joined) {
    for (const courseId of tryJson(row.target_course_ids_json, [])) attendedCourse.add(`${row.subscriber_id}|${courseId}`);
  }
  const clients = new Map();
  let unpaid = 0;
  let attended = 0;
  for (const row of rows) {
    if (clients.has(row.id)) continue;
    if (attendedCourse.has(`${row.id}|${row.course_id}`)) { attended += 1; continue; }
    if (!(await hasPaidForCourse(db, { tenantId, subscriberId: row.id, courseId: row.course_id }))) { unpaid += 1; continue; }
    clients.set(row.id, { id: row.id, name: row.name, phone: row.phone, email: row.email, branch: row.branch });
  }
  return { clients: [...clients.values()], unpaid, attended, courseIds };
}

const whenOf = at => new Date(at).toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'full', timeStyle: 'short', timeZone: 'Africa/Cairo' });

/**
 * Tell the lecturer and the live's audience. Each message has a dedupe key, so
 * announcing again (the desk's «إعادة الإشعار», or a changed time) reaches only
 * whoever was not told yet. Returns who was told.
 */
/**
 * Who hears of a live (19 Nov 2026, «خدمة العملاء ← اللايفات»): the WhatsApp goes to the clients of its course — the rule above
 * — from the branch's own number (customer service's, Dokki's for a Dokki client: lib/paymentConfirmedWhatsApp.js). The notice
 * on the site goes to the same clients, or to every client when the live is for everyone (visibility ALL_SUBSCRIBERS).
 */
const courseAudienceOf = (db, tenantId, stream) => audienceOf(db, tenantId, { ...stream, visibility: 'COURSE_SUBSCRIBERS' });

/** The site's notice («client_live»), once per client per live and moment (`marker`). */
async function noticeClients(db, { tenantId, stream, clients, title, message, marker }) {
  const data = JSON.stringify({ streamId: stream.id, marker });
  if (String(stream.visibility || '').toUpperCase() === 'ALL_SUBSCRIBERS') {
    const [result] = await db.query(
      `INSERT INTO notifications (id, tenant_id, subscriber_id, recipient_staff_id, type, title, message, data_json)
       SELECT UUID(), s.tenant_id, s.id, '__client__', 'client_live', ?, ?, ?
         FROM subscribers s
        WHERE s.tenant_id = ? AND s.deleted_at IS NULL
          AND NOT EXISTS (SELECT 1 FROM notifications n WHERE n.subscriber_id = s.id AND n.tenant_id = s.tenant_id AND n.type = 'client_live' AND n.data_json = ?)`,
      [title, message, data, tenantId, data]);
    return result.affectedRows;
  }
  let told = 0;
  for (const client of clients) {
    const [result] = await db.query(
      `INSERT INTO notifications (id, tenant_id, subscriber_id, recipient_staff_id, type, title, message, data_json)
       SELECT ?, ?, ?, '__client__', 'client_live', ?, ?, ?
        WHERE NOT EXISTS (SELECT 1 FROM notifications n WHERE n.subscriber_id = ? AND n.tenant_id = ? AND n.type = 'client_live' AND n.data_json = ?)`,
      [uuidv4(), tenantId, client.id, title, message, data, client.id, tenantId, data]);
    told += result.affectedRows;
  }
  return told;
}

const CHANNELS = ['site', 'both', 'whatsapp'];
/**
 * What goes out when a live is announced or cancelled (23 Nov 2026, the lives screen): `channels` — the site's notice only, the notice and
 * WhatsApp (today's behaviour, the default), or WhatsApp only; `reminder` — the «after two hours» reminder is queued too (an announcement
 * only); `lecturer` — the lecturer is told. Anything else is refused.
 */
function noticeOptions(raw) {
  const options = raw && typeof raw === 'object' ? raw : {};
  const channels = options.channels === undefined || options.channels === null ? 'both' : options.channels;
  if (!CHANNELS.includes(channels)) { const error = new Error('اختار طريقة الإشعار: الموقع، الموقع والواتساب، أو الواتساب'); error.statusCode = 400; throw error; }
  for (const key of ['reminder', 'lecturer']) {
    if (options[key] !== undefined && typeof options[key] !== 'boolean') { const error = new Error('اختيار التذكير والمحاضر لازم يكون نعم أو لا'); error.statusCode = 400; throw error; }
  }
  return { site: channels !== 'whatsapp', whatsapp: channels !== 'site', reminder: options.reminder !== false, lecturer: options.lecturer !== false };
}
/** The channels a live has been announced on, over every announcement. */
const channelsUsed = (before, options) => {
  const site = options.site || before === 'site' || before === 'both';
  const whatsapp = options.whatsapp || before === 'whatsapp' || before === 'both';
  return site && whatsapp ? 'both' : site ? 'site' : 'whatsapp';
};

/**
 * How many clients each channel reaches, shown before anything is sent: the site's notice goes to the course's clients (or to every client
 * when the live is for everyone), the WhatsApp to the course's clients who have a number.
 */
async function reachOf(db, tenantId, stream) {
  const audience = await courseAudienceOf(db, tenantId, stream);
  let site = audience.clients.length;
  if (String(stream.visibility || '').toUpperCase() === 'ALL_SUBSCRIBERS') {
    const [[row]] = await db.query('SELECT COUNT(*) AS n FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL', [tenantId]);
    site = Number(row.n) || 0;
  }
  const whatsapp = audience.clients.filter(client => client.phone).length;
  return { site, whatsapp, noPhone: audience.clients.length - whatsapp, unpaid: audience.unpaid, attendedBefore: audience.attended, targeted: audience.courseIds.length > 0 };
}

async function announceLiveStream(db, { tenantId, streamId, options: rawOptions }) {
  const options = noticeOptions(rawOptions);
  const [[stream]] = await db.query('SELECT * FROM live_streams WHERE id=? AND tenant_id=? LIMIT 1', [streamId, tenantId]);
  if (!stream) { const error = new Error('اللايف مش موجود'); error.statusCode = 404; throw error; }
  if (stream.status === 'CANCELLED') { const error = new Error('اللايف ده اتلغى'); error.statusCode = 409; throw error; }
  const senders = await readSenders(tenantId, db);
  const when = whenOf(stream.scheduled_at);
  const lecturer = stream.instructor_name || 'المحاضر';
  const stamp = new Date(stream.scheduled_at).getTime();
  let instructorTold = false;
  if (options.lecturer && stream.instructor_id) {
    const [[staff]] = await db.query('SELECT id, name, phone FROM staff WHERE id=? AND tenant_id=? LIMIT 1', [stream.instructor_id, tenantId]);
    if (staff) {
      await insertNotification(db, 'live', '🎥 عندك لايف', `«${stream.title}» — ${when}. افتحه من «لايفاتي» في بوابة المحاضر.`,
        { streamId: stream.id }, tenantId, staff.id);
      if (staff.phone) {
        await outbox.enqueue({
          channel: 'whatsapp', recipient: staff.phone, tenantId, refType: 'live_stream', refId: stream.id,
          dedupeKey: `live:${tenantId}:${stream.id}:${stamp}:lecturer`,
          payload: { message: `أهلاً د. ${staff.name} 🎥\nعندك لايف «${stream.title}»\nالموعد: ${when}\nرابط البث: ${stream.stream_url}`, category: 'reminder' },
        }, db);
      }
      instructorTold = true;
    }
  }
  // A live moved to another hour: what was queued for the old hour (the «after two hours» reminder) is not sent.
  await db.query(
    `UPDATE message_outbox SET status='dead', last_error='ميعاد اللايف اتغيّر', locked_at=NULL, locked_by=NULL
      WHERE tenant_id=? AND ref_type='live_stream' AND ref_id=? AND status IN ('pending','failed') AND locked_by IS NULL
        AND dedupe_key NOT LIKE ?`, [tenantId, stream.id, `live:${tenantId}:${stream.id}:${stamp}:%`]);
  const audience = await courseAudienceOf(db, tenantId, stream);
  const reminderAt = stamp - 2 * 3600 * 1000;
  const siteNotices = options.site ? await noticeClients(db, {
    tenantId, stream, clients: audience.clients, marker: `new:${stamp}`,
    title: `🎥 لايف «${stream.title}» مع ${lecturer}`, message: `الموعد: ${when}`,
  }) : 0;
  for (const client of options.whatsapp ? audience.clients : []) {
    if (!client.phone) continue;
    const link = joinLink(stream.id, client.id);
    const values = { 'الاسم': firstName(client.name), 'اللايف': stream.title, 'المحاضر': lecturer, 'الموعد': when, 'الرابط': link };
    // The list of «الإرسال التلقائي» decides the wording and the number; with no message of its own for the trigger, what was always sent.
    const announce = composeFor(senders, 'live_announce', {
      branch: client.branch, values, key: `live:${stream.id}:${stamp}:${client.id}`,
      legacy: { message: `أهلاً ${client.name || ''} 👋\nفي لايف قريب «${stream.title}» مع ${lecturer}\nالموعد: ${when}\nرابط الدخول الخاص بيك: ${link}\n— معهد الدراسات النفسية`, channelId: senderFor(senders, client.branch) },
    });
    if (!announce.skip) {
      await outbox.enqueue({
        channel: 'whatsapp', recipient: client.phone, tenantId, refType: 'live_stream', refId: stream.id, channelId: announce.channelId,
        dedupeKey: `live:${tenantId}:${stream.id}:${stamp}:${client.id}`,
        payload: { message: announce.message, category: 'reminder' },
      }, db);
    }
    const reminder = composeFor(senders, 'live_reminder', {
      branch: client.branch, values, key: `live:${stream.id}:${stamp}:${client.id}:reminder`,
      legacy: { message: `⏰ اللايف «${stream.title}» مع ${lecturer} بعد ساعتين\nادخل من هنا: ${link}`, channelId: senderFor(senders, client.branch) },
    });
    // the desk chose whether the «two hours before» reminder goes (f2), the list chooses its wording and number (f1)
    if (options.reminder && reminderAt > Date.now() && !reminder.skip) {
      await outbox.enqueue({
        channel: 'whatsapp', recipient: client.phone, tenantId, refType: 'live_stream', refId: stream.id, sendAt: new Date(reminderAt), channelId: reminder.channelId,
        dedupeKey: `live:${tenantId}:${stream.id}:${stamp}:${client.id}:reminder`,
        payload: { message: reminder.message, category: 'reminder' },
      }, db);
    }
  }
  const used = channelsUsed(stream.announced_at ? stream.announced_channels : null, options);
  await db.query('UPDATE live_streams SET announced_at=NOW(), announced_channels=? WHERE id=? AND tenant_id=?', [used, stream.id, tenantId]);
  return { channels: used, instructorTold, clients: audience.clients.length, siteNotices, noPhone: audience.clients.filter(c => !c.phone).length, unpaid: audience.unpaid, attended: audience.attended, targeted: audience.courseIds.length > 0 };
}

/**
 * «إلغاء اللايف»: kept, marked cancelled with why; the reminders still queued are dropped; the lecturer and the clients
 * who were told of it are told it is off (WhatsApp from the branch's number, and the notice on the site).
 */
async function cancelLiveStream(db, { tenantId, streamId, reason, options: rawOptions }) {
  const options = noticeOptions(rawOptions);
  const [[stream]] = await db.query('SELECT * FROM live_streams WHERE id=? AND tenant_id=? LIMIT 1', [streamId, tenantId]);
  if (!stream) { const error = new Error('اللايف مش موجود'); error.statusCode = 404; throw error; }
  if (stream.status === 'CANCELLED') { const error = new Error('اللايف ده اتلغى قبل كده'); error.statusCode = 409; throw error; }
  if (stream.status !== 'UPCOMING') { const error = new Error('اللايف ده بدأ أو خلص — مينفعش يتلغى'); error.statusCode = 409; throw error; }
  const why = String(reason || '').trim().slice(0, 500);
  await db.query("UPDATE live_streams SET status='CANCELLED', cancelled_at=NOW(), cancel_reason=? WHERE id=? AND tenant_id=?", [why || null, stream.id, tenantId]);
  const [dropped] = await db.query(
    `UPDATE message_outbox SET status='dead', last_error='اللايف اتلغى', locked_at=NULL, locked_by=NULL
      WHERE tenant_id=? AND ref_type='live_stream' AND ref_id=? AND status IN ('pending','failed') AND locked_by IS NULL`, [tenantId, stream.id]);
  const senders = await readSenders(tenantId, db);
  const when = whenOf(stream.scheduled_at);
  const lecturer = stream.instructor_name || 'المحاضر';
  const text = `اللايف «${stream.title}» مع ${lecturer} (${when}) اتلغى${why ? ` — ${why}` : ''}.`;
  if (options.lecturer && stream.instructor_id) {
    await insertNotification(db, 'live', '❌ لايف اتلغى', text, { streamId: stream.id }, tenantId, stream.instructor_id);
  }
  // Only whoever was told of it hears it is off: an announced live's audience.
  if (!stream.announced_at) return { clients: 0, siteNotices: 0, droppedReminders: dropped.affectedRows };
  const audience = await courseAudienceOf(db, tenantId, stream);
  const siteNotices = options.site ? await noticeClients(db, { tenantId, stream, clients: audience.clients, marker: 'cancelled', title: '❌ لايف اتلغى', message: text }) : 0;
  for (const client of options.whatsapp ? audience.clients : []) {
    if (!client.phone) continue;
    const cancelled = composeFor(senders, 'live_cancel', {
      branch: client.branch, key: `live:${stream.id}:cancelled:${client.id}`,
      values: { 'الاسم': firstName(client.name), 'اللايف': stream.title, 'المحاضر': lecturer, 'الموعد': when, 'السبب': why ? ` — ${why}` : '' },
      legacy: { message: `أهلاً ${client.name || ''} 👋\n${text}\nهنبلغك بالميعاد الجديد أول ما يتحدد.\n— معهد الدراسات النفسية`, channelId: senderFor(senders, client.branch) },
    });
    if (cancelled.skip) continue;
    await outbox.enqueue({
      channel: 'whatsapp', recipient: client.phone, tenantId, refType: 'live_stream_cancel', refId: stream.id, channelId: cancelled.channelId,
      dedupeKey: `live:${tenantId}:${stream.id}:cancelled:${client.id}`,
      payload: { message: cancelled.message, category: 'reminder' },
    }, db);
  }
  return { clients: audience.clients.length, siteNotices, droppedReminders: dropped.affectedRows };
}

/** A client joined — through their link or from the site. Once per live. */
/**
 * Whether a client may count as having joined this live: one aimed at courses is for the clients who hold one of them
 * (an enrolment, the course's own money, a track that holds it, a seat in a Dokki round of it); any other live is open.
 * POST /api/me/live-streams/:id/join took any signed-in client's word for it, which put strangers into the attendance
 * and into «حضر قبل كده» for the next live of that course.
 */
async function holdsALiveCourse(db, { tenantId, stream, subscriberId }) {
  const courseIds = courseIdsOf(stream);
  if (!courseIds.length) return true;
  const marks = courseIds.map(() => '?').join(',');
  const [[row]] = await db.query(
    `SELECT (
        EXISTS (SELECT 1 FROM enrollments e WHERE e.tenant_id=? AND e.subscriber_id=? AND e.status='active' AND e.course_id IN (${marks}))
        OR EXISTS (SELECT 1 FROM payments p WHERE p.tenant_id=? AND p.subscriber_id=? AND p.status='paid' AND p.deleted_at IS NULL
                      AND ${ITEM_PAYMENT_SQL} AND p.course_id IN (${marks}))
        OR EXISTS (SELECT 1 FROM payments p JOIN bundle_courses bc ON bc.bundle_id=p.bundle_id AND bc.tenant_id=p.tenant_id
                    WHERE p.tenant_id=? AND p.subscriber_id=? AND p.status='paid' AND p.deleted_at IS NULL
                      AND ${ITEM_PAYMENT_SQL} AND bc.course_id IN (${marks}))
        OR EXISTS (SELECT 1 FROM daqqi_attendees da JOIN daqqi_rounds dr ON dr.id=da.round_id AND dr.tenant_id=da.tenant_id
                    WHERE da.tenant_id=? AND da.subscriber_id=? AND dr.course_id IN (${marks}))
      ) AS ok`,
    [tenantId, subscriberId, ...courseIds, tenantId, subscriberId, ...courseIds, tenantId, subscriberId, ...courseIds, tenantId, subscriberId, ...courseIds]);
  return Boolean(row?.ok);
}

async function recordAttendance(db, { tenantId, streamId, subscriberId, via = 'link' }) {
  await db.query(
    'INSERT IGNORE INTO live_stream_attendance (id, tenant_id, stream_id, subscriber_id, via) VALUES (?,?,?,?,?)',
    [uuidv4(), tenantId, streamId, subscriberId, via]);
}

module.exports = { noticeOptions, reachOf, announceLiveStream, cancelLiveStream, audienceOf, holdsALiveCourse, joinLink, joinToken, recordAttendance, validJoin };
