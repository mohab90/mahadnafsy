'use strict';

// Each rep's own WhatsApp, linked to the system the way WhatsApp Web is: the
// system shows a QR code, the rep scans it from the phone (الإعدادات ←
// الأجهزة المرتبطة ← ربط جهاز), and from then on the system is one of that
// phone's linked devices — it receives the rep's chats and sends as them.
//
// Built on Baileys, the open-source WhatsApp Web client. It is not Meta's
// business API: WhatsApp can restrict a number that behaves like a bulk
// sender, so sends here are paced and capped per rep (WA_WEB_DAILY_LIMIT).
//
// One process holds every live connection (MAHAD_WA_WEB, below). A phone allows one session per
// linked device, and two API processes (a release overlapping the old one)
// would each open it and keep knocking the other off. The process that holds
// the database lock 'mahad:wa-web' owns the sessions; another one answers
// "busy" until the lock frees and it takes over.
//
// The link keys are files under WA_WEB_DATA_DIR, outside the release directory
// so a deploy does not unlink everyone — sealed, 0600 in 0700 folders
// (lib/whatsappWebAuthState.js). What the screens show is in the database
// (lib/whatsappWebStore.js, migration 242).

const fs = require('fs');
const path = require('path');
const QRCode = require('qrcode');
const baseLogger = require('./logger').child({ module: 'whatsapp-web' });
const { pool } = require('./db');
const store = require('./whatsappWebStore');
const { cairoDayStartUtc } = require('./dates');
const { flushed, useSealedAuthState } = require('./whatsappWebAuthState');

const DATA_DIR = process.env.WA_WEB_DATA_DIR
  || (process.env.NODE_ENV === 'production' ? '/var/lib/mahad-api/wa-web' : path.join(__dirname, '..', '.data', 'wa-web'));
// 250 a day per rep unless WA_WEB_DAILY_LIMIT says otherwise. It was 1000 — a
// personal number sending a thousand messages a day from a linked device is
// exactly the pattern WhatsApp restricts, and a restricted number is the rep's
// own phone, not a company line that can be swapped.
const DAILY_LIMIT = Math.max(1, Number(process.env.WA_WEB_DAILY_LIMIT || 250));
const MIN_GAP_MS = Math.max(0, Number(process.env.WA_WEB_MIN_GAP_MS || 1500));
const HISTORY_DAYS = Math.max(1, Number(process.env.WA_WEB_HISTORY_DAYS || 30));
// Per database (lib/lockName.js): staging on the same MariaDB held the server-wide
// name and production never got its WhatsApp sessions.
const OWNER_LOCK = require('./lockName').scopedLockName('mahad:wa-web');

const sessions = new Map();
let baileys = null;
let ownerConn = null;
let ownerTimer = null;

const keyOf = (tenantId, staffId) => `${tenantId}:${staffId}`;
const safe = value => String(value).replace(/[^A-Za-z0-9_-]/g, '_');
const authDir = (tenantId, staffId) => path.join(DATA_DIR, safe(tenantId), safe(staffId));

class WaWebError extends Error {
  constructor(statusCode, message, code) { super(message); this.statusCode = statusCode; this.code = code; }
}

async function lib() {
  if (!baileys) baileys = await import('@whiskeysockets/baileys');
  return baileys;
}

// Baileys logs through a pino-shaped object; its chatter stays at debug.
function quietLogger(bindings = {}) {
  const log = level => (obj, msg) => {
    if (level === 'error' || level === 'fatal') baseLogger.debug('[baileys]', msg || '', { ...bindings, level });
  };
  return {
    level: 'warn',
    trace: log('trace'), debug: log('debug'), info: log('info'), warn: log('warn'), error: log('error'), fatal: log('fatal'),
    child: more => quietLogger({ ...bindings, ...more }),
  };
}

async function saveState(tenantId, staffId, fields) {
  const columns = Object.keys(fields);
  await pool.query(
    `INSERT INTO wa_web_sessions (tenant_id, staff_id, ${columns.join(', ')}) VALUES (?, ?, ${columns.map(() => '?').join(', ')})
     ON DUPLICATE KEY UPDATE ${columns.map(c => `${c}=VALUES(${c})`).join(', ')}`,
    [tenantId, staffId, ...columns.map(c => fields[c])]).catch(error => baseLogger.warn('[wa-web] state not saved', error.message));
}

function isOwner() { return Boolean(ownerConn); }

/** Take the lock that makes this process the one holding the connections. */
async function claimOwnership() {
  if (ownerConn) return true;
  let conn;
  try {
    conn = await pool.getConnection();
    const [[row]] = await conn.query('SELECT GET_LOCK(?, 0) AS got', [OWNER_LOCK]);
    if (Number(row?.got) !== 1) { conn.release(); return false; }
    ownerConn = conn;
    // The lock dies with the connection; a dropped connection means another
    // process may now hold it, so this one stops acting as the owner.
    conn.connection?.on?.('error', () => { if (ownerConn === conn) dropSessions(); });
    return true;
  } catch (error) {
    if (conn && conn !== ownerConn) conn.release();
    baseLogger.warn('[wa-web] ownership check failed', error.message);
    return false;
  }
}

/**
 * Which process may hold the sessions (MAHAD_WA_WEB):
 *   unset — 'auto': whichever process takes the lock (one API process, as it
 *           has always run);
 *   1     — 'on': this instance holds them;
 *   0     — 'off': never here. With two or more web instances behind nginx
 *           (deploy/MULTI_INSTANCE.md) exactly one has 1 and nginx sends
 *           /api/staff/whatsapp-web/ to it; the others say so instead of
 *           answering «busy, try in a minute» forever.
 */
function waWebMode(env = process.env) {
  const value = String(env.MAHAD_WA_WEB ?? '').trim().toLowerCase();
  if (['1', 'true', 'on'].includes(value)) return 'on';
  if (['0', 'false', 'off'].includes(value)) return 'off';
  return 'auto';
}

/**
 * In front of every /api/staff/whatsapp-web route (lib/httpApp.js). On an
 * instance that never holds the sessions a request here reached the wrong
 * process — nginx is not pinning it — and the answer says exactly that.
 */
function instanceGuard(req, res, next) {
  if (waWebMode() !== 'off') return next();
  res.setHeader('Retry-After', '5');
  return res.status(503).json({
    error: 'الواتساب المربوط شغال على نسخة تانية من السيستم والطلب وصل للنسخة دي بالغلط — بلّغ المسؤول عن السيرفر (توجيه nginx لـ /api/staff/whatsapp-web)',
    code: 'WA_WEB_OTHER_INSTANCE',
    instance: process.env.MAHAD_INSTANCE || null,
  });
}

/**
 * Not the owner any more: another process may take the lock now, and two connections to one phone knock each other off and write one set of keys twice, so this one
 * closes its own (the link keys stay). The lock's connection dropping by itself only forgot the ownership and left the sockets open (1 Dec 2026).
 */
function dropSessions() {
  ownerConn = null;
  for (const session of sessions.values()) { try { session.sock?.end?.(undefined); } catch { /* closing */ } }
  sessions.clear();
}

/** The process is stopping: close the connections (never a logout) and let the keys being written reach the disk. */
async function stopWhatsappWeb() {
  clearInterval(ownerTimer);
  dropSessions();
  await flushed();
  // What was being decrypted when the socket closed writes its keys a moment later.
  await new Promise(resolve => setTimeout(resolve, 200));
  await flushed();
}

/** Start owning the sessions when possible, and reconnect the linked ones. */
function startWhatsappWeb() {
  if (process.env.WA_WEB_DISABLED === '1' || ownerTimer) return;
  if (waWebMode() === 'off') {
    baseLogger.info('[wa-web] MAHAD_WA_WEB=0: the WhatsApp sessions are held by another instance');
    return;
  }
  const attempt = async () => {
    if (ownerConn) {
      // Kept busy so the server's idle timeout never closes it and the lock with it.
      await ownerConn.query('SELECT 1').catch(() => {
        baseLogger.warn('[wa-web] lost the sessions lock');
        try { ownerConn?.destroy(); } catch { /* already gone */ }
        dropSessions();
      });
      return;
    }
    if (!(await claimOwnership())) return;
    baseLogger.info('[wa-web] this process holds the WhatsApp sessions');
    const [rows] = await pool.query("SELECT tenant_id, staff_id FROM wa_web_sessions WHERE status IN ('connected','linking')")
      .catch(() => [[]]);
    for (const [index, row] of rows.entries()) {
      if (!fs.existsSync(path.join(authDir(row.tenant_id, row.staff_id), 'creds.json'))) {
        await saveState(row.tenant_id, row.staff_id, { status: 'disconnected' });
        continue;
      }
      // Staggered: forty phones reconnecting in the same second look like an attack.
      setTimeout(() => connect(row.tenant_id, row.staff_id).catch(error =>
        baseLogger.warn('[wa-web] reconnect failed', { staffId: row.staff_id, error: error.message })), index * 1500);
    }
  };
  attempt();
  ownerTimer = setInterval(attempt, 30000);
  ownerTimer.unref?.();
  // Messages a rep scheduled, and campaign messages, go out from the process that holds the sessions (lib/whatsappScheduled.js).
  const scheduler = setInterval(() => { require('./whatsappScheduled').runDue(module.exports).catch(error => baseLogger.warn('[wa-web] scheduled run failed', error.message)); }, 20000);
  scheduler.unref?.();
}

function requireOwner() {
  if (!isOwner()) throw new WaWebError(503, 'خدمة الواتساب بتشتغل دلوقتي — جرّب كمان دقيقة', 'WA_WEB_BUSY');
}

/**
 * Open (or reopen) a rep's session. Without saved link keys this produces a
 * QR code for the rep to scan; with them it reconnects silently.
 */
// One at a time per rep: the boot's reconnect and the rep's own press, seconds apart, each opened a connection on the same keys — WhatsApp ends one of the two
// («stream errored out») and both write the same ratchets («failed to decrypt message», «transaction failed») (1 Dec 2026).
const connecting = new Map();
function connect(tenantId, staffId) {
  const key = keyOf(tenantId, staffId);
  if (!connecting.has(key)) connecting.set(key, openSession(tenantId, staffId).finally(() => connecting.delete(key)));
  return connecting.get(key);
}

async function openSession(tenantId, staffId) {
  requireOwner();
  const key = keyOf(tenantId, staffId);
  const existing = sessions.get(key);
  if (existing && ['connecting', 'linking', 'connected'].includes(existing.status)) return publicState(existing);

  const { default: makeWASocket, BufferJSON, initAuthCreds, proto, DisconnectReason, Browsers } = await lib();
  const dir = authDir(tenantId, staffId);
  // Not Baileys' useMultiFileAuthState, which writes the keys as plain JSON.
  const { state, saveCreds } = await useSealedAuthState(dir, { BufferJSON, initAuthCreds, proto }, { root: DATA_DIR });

  const session = existing || { tenantId, staffId, retries: 0 };
  Object.assign(session, { status: 'connecting', qr: null, qrAt: null, lastError: null, lastSendAt: 0 });
  sessions.set(key, session);

  const sock = makeWASocket({
    auth: state,
    browser: Browsers.ubuntu('Chrome'),
    logger: quietLogger({ staffId }),
    markOnlineOnConnect: false,
    syncFullHistory: false,
    generateHighQualityLinkPreview: false,
    // A phone that could not read a message asks for it again: from the database, when it is older than what Baileys keeps in memory (a restart loses that).
    getMessage: wanted => store.sentText(tenantId, staffId, wanted).catch(() => undefined),
  });
  session.sock = sock;
  const current = () => sessions.get(key) === session && session.sock === sock;

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async update => {
    if (!current()) return;
    const { connection, lastDisconnect, qr } = update;
    if (qr) {
      session.status = 'linking';
      session.qr = await QRCode.toDataURL(qr, { margin: 1, width: 280 }).catch(() => null);
      session.qrAt = Date.now();
      await saveState(tenantId, staffId, { status: 'linking' });
    }
    if (connection === 'open') {
      session.status = 'connected';
      session.qr = null;
      session.retries = 0;
      const id = String(sock.user?.id || '');
      session.phone = id.split(/[:@]/)[0] || null;
      session.name = sock.user?.name || sock.user?.verifiedName || null;
      await saveState(tenantId, staffId, {
        status: 'connected', phone: session.phone, wa_name: session.name, linked_at: new Date(), last_seen_at: new Date(), last_error: null,
      });
      baseLogger.info('[wa-web] linked', { staffId, phone: session.phone });
    }
    if (connection === 'close') {
      const code = lastDisconnect?.error?.output?.statusCode;
      const linked = Boolean(state.creds?.registered || state.creds?.me);
      session.sock = null;
      if (code === DisconnectReason.loggedOut) {
        // Unlinked from the phone: forget the keys so the next connect starts a fresh QR instead of failing forever. Not on badSession (500): Baileys gives that
        // code to every stream error it does not know, so one bad moment at WhatsApp erased a rep's link (1 Dec 2026). It reconnects like any other drop.
        fs.rmSync(dir, { recursive: true, force: true });
        session.status = 'logged_out';
        await saveState(tenantId, staffId, { status: 'logged_out', last_error: 'unlinked from the phone' });
        // The rep is told in their bell (9 Dec 2026: 16 of 18 links had dropped this way and nobody knew — chats and sends stopped quietly).
        await pool.query(
          'INSERT INTO notifications (id, tenant_id, recipient_staff_id, type, title, message, data_json) VALUES (?,?,?,?,?,?,?)',
          [require('./id').uuidv4(), tenantId, staffId, 'wa_web_unlinked', 'الواتساب بتاعك اتفصل',
            'الواتساب اتفصل من الموبايل، فالمحادثات والإرسال من السيستم وقفوا. اربطه تاني من تاب «الواتساب» بمسح الكود.', JSON.stringify({ tab: 'whatsapp' })],
        ).catch(error => baseLogger.warn('[wa-web] unlink notice not written', { staffId, error: error.message }));
        return;
      }
      if (!linked) {
        // The QR codes ran out with nobody scanning: wait for the rep to ask again. Closed before any code was shown, WhatsApp refused the connection itself — on
        // 5 Dec 2026 it refused the library's old version (405) and the rep's button only spun and came back, with nothing said anywhere (6 Dec, the owner: «ليه مش
        // بيظهر الكود ؟»). That one is said: in the log, and to the rep.
        const refused = !session.qrAt;
        if (refused) baseLogger.warn('[wa-web] WhatsApp closed the connection before a code', { staffId, code, error: lastDisconnect?.error?.message });
        session.status = 'disconnected';
        session.qr = null;
        session.lastError = refused ? `واتساب رفض الاتصال قبل ما يطلع الكود (${code || 'من غير سبب'}) — جرّب كمان شوية، ولو اتكررت بلّغ الإدارة` : null;
        await saveState(tenantId, staffId, { status: 'disconnected', last_error: session.lastError });
        return;
      }
      // A linked session dropped (network, a restart WhatsApp asks for right
      // after linking): reconnect, backing off up to a minute.
      session.status = 'reconnecting';
      session.retries += 1;
      const delay = code === DisconnectReason.restartRequired ? 500
        : Math.min(code === DisconnectReason.badSession ? 10 * 60000 : 60000, 2000 * 2 ** Math.min(session.retries, code === DisconnectReason.badSession ? 9 : 5));
      setTimeout(() => {
        if (sessions.get(key) !== session || session.status !== 'reconnecting' || !isOwner()) return;
        connect(tenantId, staffId).catch(error => baseLogger.warn('[wa-web] reconnect failed', { staffId, error: error.message }));
      }, delay).unref?.();
    }
  });

  sock.ev.on('messages.upsert', async ({ messages, type }) => {
    if (!current()) return;
    try {
      const live = type === 'notify';
      const parsed = (messages || []).map(store.parseWaMessage).filter(Boolean);
      const fresh = await store.recordMessages(tenantId, staffId, parsed, { countUnread: live });
      if (live) {
        for (const row of fresh) {
          const match = await store.matchChat(tenantId, staffId, row.jid);
          await store.logToCrm(tenantId, staffId, row, match);
          if (!row.fromMe) await store.refreshInterest(tenantId, staffId, row.jid);
          if (!row.fromMe) await recordConsentFromRepChat(tenantId, row, match);
        }
        await saveState(tenantId, staffId, { last_seen_at: new Date() });
      }
    } catch (error) { baseLogger.warn('[wa-web] messages not stored', { staffId, error: error.message }); }
  });

  // A phone linked again sends its history in many chunks at once. Stored all together they held every database connection: on 8 Dec 2026 at 12:04 one
  // re-link filled the pool («Queue limit reached», inserts waiting 15–21 s), the API passed 1.5 GB and was restarted, and the desks saw «مفيش اتصال بالسيرفر»
  // on their payments. The chunks are stored one after another, one connection at a time.
  let history = Promise.resolve();
  sock.ev.on('messaging-history.set', ({ messages, contacts }) => {
    if (!current()) return;
    const since = Date.now() - HISTORY_DAYS * 86400000;
    const parsed = (messages || []).map(store.parseWaMessage).filter(row => row && row.sentAt.getTime() >= since);
    history = history.then(async () => {
      if (!current()) return;
      await store.recordMessages(tenantId, staffId, parsed, { countUnread: false });
      await store.recordContactNames(tenantId, staffId, contacts);
    }).catch(error => { baseLogger.warn('[wa-web] history not stored', { staffId, error: error.message }); });
  });

  // Ticks: sent, delivered, read — «مين رسالته مفتوحة ومين لاء».
  sock.ev.on('messages.update', updates => { if (current()) store.recordReceipts(tenantId, staffId, updates).catch(() => {}); });

  sock.ev.on('contacts.upsert', contacts => { if (current()) store.recordContactNames(tenantId, staffId, contacts).catch(() => {}); });

  return publicState(session);
}

/**
 * «ستوب» / «ابدأ» typed to a rep's own WhatsApp counts as it does on the
 * company number (lib/whatsappInbound.js): same list, so promotions from any
 * number stop. No automatic answer from here — this is the rep's own phone and
 * their own conversation, and they see the message.
 */
async function recordConsentFromRepChat(tenantId, row, match) {
  const subjectType = match?.subscriberId ? 'subscriber' : match?.leadId ? 'lead' : null;
  if (!subjectType) return;
  const { isOptOut, isOptIn } = require('./whatsappInbound');
  const command = isOptOut(row.body) ? 'stop' : isOptIn(row.body) ? 'start' : null;
  if (!command) return;
  const consent = require('./marketingConsent');
  try {
    // «ابدأ» undoes a «ستوب»; from someone who never stopped it is just a word.
    if (command === 'start' && !(await consent.isSuppressed(tenantId, 'whatsapp', row.phone))) return;
    await consent.setMarketingConsent({
      tenantId, subjectType, subjectId: match.subscriberId || match.leadId, channel: 'whatsapp',
      subscribed: command === 'start', source: 'whatsapp_rep_chat',
    });
  } catch (error) { baseLogger.warn('[wa-web] consent change not recorded', error.message); }
}

function publicState(session) {
  return {
    status: session.status,
    qr: session.status === 'linking' ? session.qr : null,
    phone: session.phone || null,
    name: session.name || null,
    lastError: session.lastError || null,
  };
}

/** What the tab shows at the top: linked, waiting for a scan, or not linked. */
async function getState(tenantId, staffId) {
  const live = sessions.get(keyOf(tenantId, staffId));
  if (live && isOwner()) return publicState(live);
  const [[row]] = await pool.query(
    'SELECT status, phone, wa_name, last_error FROM wa_web_sessions WHERE tenant_id=? AND staff_id=?', [tenantId, staffId]);
  // A row saying "connected" with no live session here means it is still
  // reconnecting (or another process holds it) — not linked from the rep's view yet.
  const status = !row ? 'disconnected' : row.status === 'connected' ? 'reconnecting' : row.status;
  return { status, qr: null, phone: row?.phone || null, name: row?.wa_name || null, lastError: row?.last_error || null };
}

async function logout(tenantId, staffId) {
  requireOwner();
  const key = keyOf(tenantId, staffId);
  const session = sessions.get(key);
  sessions.delete(key);
  if (session?.sock) {
    await session.sock.logout().catch(() => {});
    session.sock.end?.(undefined);
  }
  fs.rmSync(authDir(tenantId, staffId), { recursive: true, force: true });
  await saveState(tenantId, staffId, { status: 'logged_out', last_error: null });
}

async function sentToday(tenantId, staffId) {
  const [[row]] = await pool.query(
    `SELECT COUNT(*) AS n FROM wa_web_messages
      WHERE tenant_id=? AND sent_by_system=1 AND sent_at >= ? AND staff_id=?`, [tenantId, cairoDayStartUtc(), staffId]);
  return Number(row?.n || 0);
}

// What the attach and microphone buttons may send (lib/inboxMedia.js): a picture, a video, a voice note or other audio, a PDF, an office or
// a text file — never an executable — up to 7 MB (the API reads 10 MB of JSON, and base64 is a third larger than the file). A recorded voice
// note goes out as a WhatsApp voice message (Ogg/Opus, ptt), 26 Nov 2026.
const inboxMedia = require('./inboxMedia');
function checkedMedia(media) {
  try { return inboxMedia.readMedia(media); } catch (error) { throw new WaWebError(400, error.message); }
}

/**
 * Send a text from the rep's own WhatsApp to a chat or a phone number,
 * record it, and put it on the lead's or client's timeline.
 */
async function sendText(tenantId, staffId, { jid, phone, text, media = null }) {
  requireOwner();
  const body = String(text || '').trim();
  const file = media ? checkedMedia(media) : null;
  if (!body && !file) throw new WaWebError(400, 'اكتب الرسالة الأول');
  if (body.length > 4000) throw new WaWebError(400, 'الرسالة طويلة جداً');
  const session = sessions.get(keyOf(tenantId, staffId));
  if (!session?.sock || session.status !== 'connected') {
    throw new WaWebError(409, 'الواتساب بتاعك مش مربوط — اربطه من الكود الأول', 'WA_WEB_NOT_LINKED');
  }
  const to = jid ? String(jid) : store.jidForPhone(phone);
  if (!to || !/@(s\.whatsapp\.net|lid)$/.test(to)) throw new WaWebError(400, 'الرقم مش صالح للإرسال');

  // The day's count is read, then this send is reserved with nothing awaited in between: two sends at the same moment each read the count before
  // either was recorded, and both went out past the cap (6 Dec 2026 review, B10). A reservation lasts until the send is recorded or fails.
  const counted = await sentToday(tenantId, staffId);
  if (counted + (session.reserved || 0) >= DAILY_LIMIT) {
    throw new WaWebError(429, `وصلت للحد اليومي (${DAILY_LIMIT} رسالة) — ده لحماية رقمك من الحظر`, 'WA_WEB_DAILY_LIMIT');
  }
  session.reserved = (session.reserved || 0) + 1;
  try {
    return await sendReserved(tenantId, staffId, session, { jid, to, body, file });
  } finally {
    session.reserved -= 1;
  }
}

async function sendReserved(tenantId, staffId, session, { jid, to, body, file }) {
  // Paced per rep: a burst of identical messages is what gets a number banned.
  const wait = session.lastSendAt + MIN_GAP_MS - Date.now();
  session.lastSendAt = Math.max(Date.now(), session.lastSendAt + MIN_GAP_MS);
  if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait));

  if (!jid) {
    // A number typed by hand: check it is on WhatsApp before sending into the void.
    const [found] = await session.sock.onWhatsApp(to).catch(() => []);
    if (found && found.exists === false) throw new WaWebError(404, 'الرقم ده مش عليه واتساب');
  }
  const caption = body ? { caption: body } : {};
  const ready = file ? await inboxMedia.forWhatsApp(file).catch(error => { throw new WaWebError(400, error.message); }) : null;
  const content = !ready ? { text: body }
    : ready.kind === 'image' ? { image: ready.buffer, ...caption }
      : ready.kind === 'video' ? { video: ready.buffer, mimetype: ready.mimeType, ...caption }
        : ready.kind === 'audio' ? { audio: ready.buffer, mimetype: ready.mimeType === 'audio/ogg' ? 'audio/ogg; codecs=opus' : ready.mimeType, ptt: ready.voice === true }
          : { document: ready.buffer, mimetype: ready.mimeType, fileName: ready.fileName, ...caption };
  const sent = await session.sock.sendMessage(to, content);
  const row = store.parseWaMessage({ ...sent, key: { ...(sent?.key || {}), remoteJid: sent?.key?.remoteJid || to, fromMe: true } })
    || { jid: to, phone: store.phoneOfJid(to), waId: String(sent?.key?.id || `local-${Date.now()}`), fromMe: true,
      body: body || inboxMedia.mediaLabel(file, ''), kind: !file ? 'text' : file.kind, sentAt: new Date() };
  await store.recordMessages(tenantId, staffId, [row], { sentBySystem: true, countUnread: false });
  // The phone may have echoed the message back before this line ran, in which
  // case it was stored as sent from the phone; it was sent from here.
  await pool.query('UPDATE wa_web_messages SET sent_by_system=1 WHERE tenant_id=? AND staff_id=? AND wa_id=?',
    [tenantId, staffId, row.waId]);
  const match = await store.matchChat(tenantId, staffId, row.jid);
  await store.logToCrm(tenantId, staffId, row, match);
  return { ...row, ...match, sentToday: await sentToday(tenantId, staffId), dailyLimit: DAILY_LIMIT };
}

// Tests stand in a fake phone connection; nothing in the app calls these.
const _testing = {
  attach(tenantId, staffId, sock) {
    ownerConn = ownerConn || { query: async () => [[]], destroy() {} };
    sessions.set(keyOf(tenantId, staffId), { tenantId, staffId, sock, status: 'connected', lastSendAt: 0, retries: 0 });
  },
  useLibrary(stub) { baileys = stub; },
  reset() { sessions.clear(); ownerConn = null; },
};

module.exports = {
  WaWebError, waWebMode, instanceGuard, startWhatsappWeb, stopWhatsappWeb, connect, getState, logout, sendText, sentToday, isOwner, DAILY_LIMIT, _testing,
};
