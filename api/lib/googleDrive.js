'use strict';

// Google Drive for the client's pictures — their personal photo and identity card — and the
// screenshots of transfers: «اي عميل بيرفع صورته او صورة بطاقته تترفع علي جوجل درايف وتبقي
// علي السيستم لينك فقط» (18 Nov 2026). The system keeps only the file's link.
//
// Two ways to sign in, whichever the owner set up (docs/GOOGLE_DRIVE_SETUP_AR.md):
//
//   A service account, into a folder of a SHARED DRIVE (Google Workspace):
//     GOOGLE_SERVICE_ACCOUNT_EMAIL   the service account's e-mail
//     GOOGLE_PRIVATE_KEY             its private key (the \n of an .env line are fine)
//   Google: «Service accounts don't have storage quota and can't own any files» — into a folder
//   of a personal My Drive every upload is refused with storageQuotaExceeded. That is said in
//   Arabic (describeDriveError), with the way out.
//
//   The owner's own Google account (a personal Gmail), by a refresh token that
//   api/tools/google-drive-connect.cjs obtains once:
//     GOOGLE_OAUTH_CLIENT_ID, GOOGLE_OAUTH_CLIENT_SECRET, GOOGLE_OAUTH_REFRESH_TOKEN
//
//   Both:  GOOGLE_DRIVE_FOLDER_ID   the folder the pictures go into
//
// The files are NOT made public: an identity card is not for anyone with the link. Whoever the
// folder is shared with opens them from the link. No library: node:crypto signs the JWT, and
// each call is one fetch.

const crypto = require('node:crypto');

const GOOGLE = {
  token: 'https://oauth2.googleapis.com/token',
  api: 'https://www.googleapis.com/drive/v3',
  upload: 'https://www.googleapis.com/upload/drive/v3',
};
// A service account sees only what is shared with it, so the full scope is no wider than the
// folder; drive.file would not even let it see a folder it did not create. The owner's own
// account uses drive.file: the connect tool creates the folder, so the app sees that folder only.
const SCOPE = { service_account: 'https://www.googleapis.com/auth/drive', oauth: 'https://www.googleapis.com/auth/drive.file' };

// What a stored link may be: a Drive file, never an arbitrary address a caller typed.
const DRIVE_LINK = /^https:\/\/drive\.google\.com\/(?:file\/d\/|open\?id=)[A-Za-z0-9_-]{10,}(?:\/view)?(?:\?[\w=&%-]*)?$/;

/**
 * Where Google is. GOOGLE_DRIVE_FAKE_URL points the lab and the integration tests at a local
 * stand-in (api/tests/_fakeDrive.js); it is ignored in production.
 */
function endpoints(env = process.env) {
  const fake = String(env.GOOGLE_DRIVE_FAKE_URL || '').trim().replace(/\/+$/, '');
  if (!fake || env.NODE_ENV === 'production' || !/^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(fake)) return GOOGLE;
  return { token: `${fake}/token`, api: `${fake}/drive/v3`, upload: `${fake}/upload/drive/v3` };
}

function readConfig(env = process.env) {
  const email = String(env.GOOGLE_SERVICE_ACCOUNT_EMAIL || '').trim();
  const key = String(env.GOOGLE_PRIVATE_KEY || '').replace(/\\n/g, '\n').trim();
  const clientId = String(env.GOOGLE_OAUTH_CLIENT_ID || '').trim();
  const clientSecret = String(env.GOOGLE_OAUTH_CLIENT_SECRET || '').trim();
  const refreshToken = String(env.GOOGLE_OAUTH_REFRESH_TOKEN || '').trim();
  const folderId = String(env.GOOGLE_DRIVE_FOLDER_ID || '').trim();
  const mode = email && key.includes('PRIVATE KEY') ? 'service_account'
    : clientId && clientSecret && refreshToken ? 'oauth' : null;
  const folderOk = /^[A-Za-z0-9_-]{10,}$/.test(folderId);
  return {
    mode, email, key, clientId, clientSecret, refreshToken, folderId,
    configured: Boolean(mode && folderOk),
    // What is missing, for the settings panel — names of fields, never their values.
    missing: [
      ...(mode ? [] : ['account']),
      ...(folderOk ? [] : ['folder']),
    ],
    urls: endpoints(env),
  };
}

const isConfigured = (env = process.env) => readConfig(env).configured;

const b64url = value => Buffer.from(value).toString('base64').replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');

function driveError(code, message, extra = {}) {
  const error = new Error(message);
  error.code = code;
  Object.assign(error, extra);
  return error;
}

function signedAssertion({ email, key }, nowSeconds) {
  const header = b64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claims = b64url(JSON.stringify({ iss: email, scope: SCOPE.service_account, aud: GOOGLE.token, iat: nowSeconds, exp: nowSeconds + 3600 }));
  let signature;
  try { signature = crypto.createSign('RSA-SHA256').update(`${header}.${claims}`).sign(key); } catch (error) {
    throw driveError('DRIVE_AUTH_FAILED', `The private key cannot sign (${error.message})`, { reason: 'bad_private_key' });
  }
  return `${header}.${claims}.${b64url(signature)}`;
}

let cached = { token: null, expiresAt: 0, who: '' };

async function accessToken(config, { fetchImpl = global.fetch, now = Date.now } = {}) {
  const who = `${config.mode}:${config.mode === 'oauth' ? config.clientId : config.email}`;
  if (cached.token && cached.who === who && cached.expiresAt - 60_000 > now()) return cached.token;
  const form = config.mode === 'oauth'
    ? { grant_type: 'refresh_token', client_id: config.clientId, client_secret: config.clientSecret, refresh_token: config.refreshToken }
    : { grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: signedAssertion(config, Math.floor(now() / 1000)) };
  let response;
  try {
    response = await fetchImpl(config.urls.token, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(form).toString(),
    });
  } catch (error) {
    throw driveError('DRIVE_UNREACHABLE', `Google could not be reached (${error.message})`);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok || !body.access_token) {
    throw driveError('DRIVE_AUTH_FAILED', `Google refused the ${config.mode === 'oauth' ? 'account' : 'service account'} (${response.status}${body.error ? ` ${body.error}` : ''})`,
      { status: response.status, reason: body.error || '' });
  }
  cached = { token: body.access_token, expiresAt: now() + Number(body.expires_in || 3600) * 1000, who };
  return cached.token;
}

/** Google's reason for a refusal: error.errors[0].reason, else error.status (e.g. PERMISSION_DENIED). */
function googleReason(body) {
  const error = body && typeof body === 'object' ? body.error : null;
  if (!error || typeof error !== 'object') return '';
  const first = Array.isArray(error.errors) ? error.errors[0] : null;
  const detail = Array.isArray(error.details) ? error.details.find(item => item && item.reason) : null;
  return String(first?.reason || detail?.reason || error.status || '');
}

/** One Drive call; resolves the parsed JSON (or the bytes, with `raw`). Throws a coded error. */
async function driveCall(config, { method = 'GET', url, headers = {}, body, raw = false, respond = false, code = 'DRIVE_REQUEST_FAILED' }, deps = {}) {
  const { fetchImpl = global.fetch } = deps;
  const token = await accessToken(config, deps);
  let response;
  try {
    response = await fetchImpl(url, { method, headers: { Authorization: `Bearer ${token}`, ...headers }, body });
  } catch (error) {
    throw driveError('DRIVE_UNREACHABLE', `Google Drive could not be reached (${error.message})`);
  }
  if (response.ok) {
    if (respond) return response;
    if (raw) return Buffer.from(await response.arrayBuffer());
    if (response.status === 204) return {};
    return response.json().catch(() => ({}));
  }
  const failure = await response.json().catch(() => ({}));
  // A token revoked meanwhile is fetched again next time.
  if (response.status === 401) cached = { token: null, expiresAt: 0, who: '' };
  throw driveError(code, `Google Drive refused (${response.status}${failure.error?.message ? `: ${failure.error.message}` : ''})`,
    { status: response.status, reason: googleReason(failure) });
}

const safeName = value => String(value || 'file').replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/\s+/g, ' ').trim().slice(0, 120) || 'file';

function notConfigured() {
  return driveError('DRIVE_NOT_CONFIGURED', 'Google Drive is not configured');
}

/**
 * Upload one picture into the folder; resolves { id, name, url }.
 * Throws an Error with .code DRIVE_NOT_CONFIGURED | DRIVE_AUTH_FAILED | DRIVE_UPLOAD_FAILED |
 * DRIVE_UNREACHABLE, and Google's .status / .reason — describeDriveError() says it in Arabic.
 */
async function uploadImage({ name, mimeType, buffer }, { env = process.env, fetchImpl = global.fetch, now = Date.now } = {}) {
  const config = readConfig(env);
  if (!config.configured) throw notConfigured();
  const boundary = `mahad${crypto.randomBytes(12).toString('hex')}`;
  const metadata = JSON.stringify({ name: safeName(name), parents: [config.folderId] });
  const body = Buffer.concat([
    Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${metadata}\r\n--${boundary}\r\nContent-Type: ${mimeType}\r\n\r\n`),
    buffer,
    Buffer.from(`\r\n--${boundary}--`),
  ]);
  const file = await driveCall(config, {
    method: 'POST',
    url: `${config.urls.upload}/files?uploadType=multipart&supportsAllDrives=true&fields=id,name,webViewLink`,
    headers: { 'Content-Type': `multipart/related; boundary=${boundary}` },
    body,
    code: 'DRIVE_UPLOAD_FAILED',
  }, { fetchImpl, now });
  if (!file.id) throw driveError('DRIVE_UPLOAD_FAILED', 'Google Drive answered without a file id', { status: 200, reason: '' });
  return { id: file.id, name: file.name || name, url: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view` };
}

// Google takes a multipart upload up to 5 MB; a larger file (a course's PDF) goes in a resumable one: the metadata first, then the bytes to the address Google gives.
const MULTIPART_MAX = 4 * 1024 * 1024;

/** Upload any file into the folder (6 Dec 2026: a course's picture and its PDFs); resolves { id, name, url }, and throws like uploadImage. */
async function uploadFile({ name, mimeType, buffer }, deps = {}) {
  if (buffer.length <= MULTIPART_MAX) return uploadImage({ name, mimeType, buffer }, deps);
  const { env = process.env } = deps;
  const config = readConfig(env);
  if (!config.configured) throw notConfigured();
  const start = await driveCall(config, {
    method: 'POST',
    url: `${config.urls.upload}/files?uploadType=resumable&supportsAllDrives=true&fields=id,name,webViewLink`,
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Type': mimeType, 'X-Upload-Content-Length': String(buffer.length) },
    body: JSON.stringify({ name: safeName(name), parents: [config.folderId] }),
    respond: true,
    code: 'DRIVE_UPLOAD_FAILED',
  }, deps);
  const location = start.headers.get('location');
  if (!location) throw driveError('DRIVE_UPLOAD_FAILED', 'Google Drive gave no upload address', { status: start.status, reason: '' });
  const file = await driveCall(config, { method: 'PUT', url: location, headers: { 'Content-Type': mimeType }, body: buffer, code: 'DRIVE_UPLOAD_FAILED' }, deps);
  if (!file.id) throw driveError('DRIVE_UPLOAD_FAILED', 'Google Drive answered without a file id', { status: 200, reason: '' });
  return { id: file.id, name: file.name || name, url: file.webViewLink || `https://drive.google.com/file/d/${file.id}/view` };
}

/** Move one of the system's own files to Drive's bin (a course PDF replaced or removed): restorable from the bin for 30 days. */
async function trashFile(fileId, { env = process.env, fetchImpl = global.fetch, now = Date.now } = {}) {
  const config = readConfig(env);
  if (!config.configured) throw notConfigured();
  await driveCall(config, {
    method: 'PATCH', url: `${config.urls.api}/files/${encodeURIComponent(String(fileId))}?supportsAllDrives=true`,
    headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }), code: 'DRIVE_REQUEST_FAILED',
  }, { fetchImpl, now });
}

/**
 * Read one of the system's own files back (29 Nov 2026, «خلي السيستم يعرض الصورة»): the desk opens a client's picture through the system, which reads it from Drive
 * with its own account, so the folder is shared with nobody. Resolves { buffer, mimeType, name }. The id comes from a link the system stored, never from a caller.
 */
async function readFile(fileId, { env = process.env, fetchImpl = global.fetch, now = Date.now } = {}) {
  const config = readConfig(env);
  if (!config.configured) throw notConfigured();
  const id = encodeURIComponent(String(fileId));
  const meta = await driveCall(config, { url: `${config.urls.api}/files/${id}?fields=id,name,mimeType&supportsAllDrives=true`, code: 'DRIVE_READ_FAILED' }, { fetchImpl, now });
  const buffer = await driveCall(config, { url: `${config.urls.api}/files/${id}?alt=media&supportsAllDrives=true`, raw: true, code: 'DRIVE_READ_FAILED' }, { fetchImpl, now });
  return { buffer, mimeType: String(meta.mimeType || 'application/octet-stream'), name: meta.name || '' };
}

/** The Drive file id of a link the system stored (…/file/d/<id>/… or …open?id=<id>), or null. */
function fileIdOf(link) {
  const clean = cleanDriveLink(link);
  if (!clean) return null;
  return (clean.match(/\/file\/d\/([A-Za-z0-9_-]{10,})/) || clean.match(/[?&]id=([A-Za-z0-9_-]{10,})/) || [])[1] || null;
}

/**
 * «اختبار الاتصال»: sign in, find the folder, upload a 1-pixel picture, read it back, put it in
 * the bin. Resolves { ok, mode, folder, steps:[{ key, ok, message }] } — every message in Arabic.
 */
const TEST_PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

async function testConnection({ env = process.env, fetchImpl = global.fetch, now = Date.now } = {}) {
  const config = readConfig(env);
  const steps = [];
  const deps = { fetchImpl, now };
  const result = extra => ({ ok: steps.every(step => step.ok), mode: config.mode, ...extra, steps });
  const fail = (key, error) => { steps.push({ key, ok: false, message: describeDriveError(error, { mode: config.mode, email: config.email }) }); return result({}); };

  if (!config.configured) {
    steps.push({ key: 'config', ok: false, message: describeDriveError(notConfigured(), { missing: config.missing }) });
    return result({});
  }
  steps.push({ key: 'config', ok: true, message: config.mode === 'oauth' ? 'المفاتيح موجودة — الرفع بحساب جوجل بتاع المعهد.' : `المفاتيح موجودة — الرفع بحساب الخدمة ${config.email}.` });

  // Clear any token of an earlier configuration: the test is of what is set now.
  resetTokenCache();
  try { await accessToken(config, deps); } catch (error) { return fail('token', error); }
  steps.push({ key: 'token', ok: true, message: 'جوجل قبل المفتاح ودّانا إذن الدخول.' });

  let folder;
  try {
    folder = await driveCall(config, {
      url: `${config.urls.api}/files/${encodeURIComponent(config.folderId)}?supportsAllDrives=true&fields=id,name,mimeType,driveId,trashed,capabilities(canAddChildren)`,
      code: 'DRIVE_FOLDER_FAILED',
    }, deps);
  } catch (error) { return fail('folder', error); }
  if (folder.mimeType && folder.mimeType !== 'application/vnd.google-apps.folder') {
    return fail('folder', driveError('DRIVE_NOT_A_FOLDER', 'not a folder'));
  }
  if (folder.trashed) return fail('folder', driveError('DRIVE_FOLDER_TRASHED', 'folder in the bin'));
  if (folder.capabilities && folder.capabilities.canAddChildren === false) {
    return fail('folder', driveError('DRIVE_FOLDER_READ_ONLY', 'read only'));
  }
  const sharedDrive = Boolean(folder.driveId);
  steps.push({ key: 'folder', ok: true, message: `لقينا الفولدر «${folder.name || config.folderId}»${sharedDrive ? ' (جوه Shared Drive)' : ''} وعندنا صلاحية نضيف فيه.` });

  let file;
  try {
    file = await uploadImage({ name: `اختبار-الاتصال-${new Date(now()).toISOString().slice(0, 19).replace(/[T:]/g, '-')}.png`, mimeType: 'image/png', buffer: TEST_PIXEL }, { env, fetchImpl, now });
  } catch (error) { return fail('upload', error); }
  steps.push({ key: 'upload', ok: true, message: 'رفعنا صورة اختبار (نقطة واحدة) على الفولدر.' });

  try {
    const back = await driveCall(config, { url: `${config.urls.api}/files/${encodeURIComponent(file.id)}?alt=media&supportsAllDrives=true`, raw: true, code: 'DRIVE_READ_FAILED' }, deps);
    if (!back.equals(TEST_PIXEL)) throw driveError('DRIVE_READ_MISMATCH', 'the file read back is not the one uploaded');
  } catch (error) { return fail('read', error); }
  steps.push({ key: 'read', ok: true, message: 'قرينا الصورة تاني من درايف وطلعت هي هي.' });

  try {
    await driveCall(config, {
      method: 'PATCH',
      url: `${config.urls.api}/files/${encodeURIComponent(file.id)}?supportsAllDrives=true&fields=id,trashed`,
      headers: { 'Content-Type': 'application/json; charset=UTF-8' },
      body: JSON.stringify({ trashed: true }),
      code: 'DRIVE_TRASH_FAILED',
    }, deps);
    steps.push({ key: 'cleanup', ok: true, message: 'شلنا صورة الاختبار (راحت سلة المهملات).' });
  } catch (error) {
    // The connection works; only the test picture stays. Said, not counted as a failure.
    steps.push({ key: 'cleanup', ok: true, warning: true, message: 'الاتصال شغال، بس معرفناش نشيل صورة الاختبار — امسحها بإيدك من الفولدر لو حبيت.' });
  }
  return result({ folder: { name: folder.name || '', sharedDrive } });
}

/**
 * What went wrong, in Egyptian Arabic, for the screen and for the client — never a raw code.
 * `context.mode` and `context.email` sharpen it (a personal Drive, the account to share with).
 */
function describeDriveError(error, context = {}) {
  const code = error?.code || '';
  const reason = String(error?.reason || '');
  const status = Number(error?.status || 0);
  const account = context.email ? ` (${context.email})` : '';
  if (code === 'DRIVE_NOT_CONFIGURED') {
    return 'رفع الصور على جوجل درايف مش متفعّل لسه — مفاتيح جوجل درايف مش متضافة على السيرفر. المسئول يتابعها من الإعدادات ← جوجل درايف.';
  }
  if (code === 'DRIVE_UNREACHABLE') return 'مقدرناش نوصل لجوجل درايف دلوقتي — جرّب تاني بعد دقيقة.';
  if (code === 'DRIVE_AUTH_FAILED') {
    if (reason === 'bad_private_key') return 'المفتاح الخاص (private key) مش مكتوب صح — انسخه تاني من ملف الـ JSON كامل من «-----BEGIN» لحد «END PRIVATE KEY-----».';
    if (reason === 'invalid_client' || reason === 'unauthorized_client') return 'جوجل رفض رقم التطبيق أو الرقم السري بتاعه (Client ID / Client Secret) — راجعهم من Google Cloud.';
    if (context.mode === 'oauth') {
      return 'الإذن اللي اديته لحساب جوجل اتلغى أو انتهى — شغّل أداة الربط تاني وخد مفتاح جديد. (لو التطبيق في Google Cloud لسه «Testing» الإذن بيخلص بعد 7 أيام — خليه «In production».)';
    }
    return 'جوجل رفض مفتاح حساب الخدمة — المفتاح غلط أو اتمسح، أو الإيميل مش بتاع نفس المفتاح. اعمل مفتاح JSON جديد لحساب الخدمة وابعته.';
  }
  if (reason === 'accessNotConfigured' || reason === 'SERVICE_DISABLED') {
    return '«Google Drive API» مش متفعّلة في مشروع Google Cloud — فعّلها من APIs & Services ← Library وجرّب بعد دقيقتين.';
  }
  if (reason === 'storageQuotaExceeded') {
    if (context.mode !== 'oauth') {
      return 'جوجل رفض الرفع لأن حساب الخدمة مالوش مساحة تخزين، فمينفعش يرفع على فولدر في درايف شخصي. الحل: الفولدر يكون جوه Shared Drive (لو عندكم Google Workspace)، أو اربطوا حساب جوجل بتاع المعهد نفسه بأداة الربط.';
    }
    return 'مساحة جوجل درايف خلصت — فضّي مساحة أو زوّد الباقة.';
  }
  if (reason === 'teamDriveFileLimitExceeded' || reason === 'numChildrenInNonRootLimitExceeded') return 'الفولدر وصل لأقصى عدد ملفات جوجل بيسمح بيه — اعمل فولدر جديد وغيّر رقمه.';
  if (reason === 'rateLimitExceeded' || reason === 'userRateLimitExceeded' || status === 429) return 'جوجل درايف مشغول دلوقتي — جرّب تاني بعد دقيقة.';
  if (code === 'DRIVE_NOT_A_FOLDER') return 'رقم الفولدر ده لملف مش لفولدر — انسخ الرقم من لينك الفولدر نفسه (بعد folders/).';
  if (code === 'DRIVE_FOLDER_TRASHED') return 'الفولدر ده في سلة المهملات في درايف — رجّعه أو اعمل فولدر جديد.';
  if (code === 'DRIVE_FOLDER_READ_ONLY' || reason === 'insufficientFilePermissions' || reason === 'teamDriveMembershipRequired') {
    return `الفولدر متشارك مع حساب الرفع${account} بصلاحية «عرض» بس — غيّرها لـ «محرر» (Editor)${context.mode === 'oauth' ? '' : '، ولو Shared Drive خليه «مدير محتوى» (Content manager)'}.`;
  }
  if (status === 404 || reason === 'notFound') {
    return context.mode === 'oauth'
      ? 'الفولدر مش موجود أو مش متاح للتطبيق — استخدم رقم الفولدر اللي أداة الربط طلّعته.'
      : `الفولدر مش لاقيينه: يا إما رقمه غلط، يا إما مش متشارك مع حساب الخدمة${account}. افتح الفولدر ← مشاركة ← حط إيميل حساب الخدمة بصلاحية «محرر».`;
  }
  if (status === 403) return `جوجل درايف رفض الطلب — تأكد إن الفولدر متشارك مع حساب الرفع${account} بصلاحية «محرر».`;
  if (code === 'DRIVE_READ_MISMATCH') return 'الصورة اللي قريناها من درايف مش هي اللي رفعناها — حاجة غلط في الاتصال، جرّب تاني.';
  return 'تعذّر الرفع على جوجل درايف — جرّب تاني، ولو فضلت المشكلة المسئول يعمل «اختبار الاتصال» من الإعدادات.';
}

/** A link worth storing: a Drive file link, or null. */
function cleanDriveLink(value) {
  const link = String(value || '').trim();
  return link.length <= 500 && DRIVE_LINK.test(link) ? link : null;
}

/** { personal, id, qualification } of whatever a payment carried, each a clean Drive link or null. */
function cleanPhotoLinks(photos) {
  const source = photos && typeof photos === 'object' ? photos : {};
  return { personal: cleanDriveLink(source.personal), id: cleanDriveLink(source.id), qualification: cleanDriveLink(source.qualification) };
}

function resetTokenCache() { cached = { token: null, expiresAt: 0, who: '' }; }

/** What the settings panel may show: never the key, the secret or the token. */
function publicStatus(env = process.env) {
  const config = readConfig(env);
  return {
    configured: config.configured,
    mode: config.mode,
    account: config.mode === 'service_account' ? config.email : null,
    folderId: config.folderId || null,
    missing: config.missing,
  };
}

module.exports = {
  readConfig, isConfigured, uploadImage, uploadFile, trashFile, readFile, fileIdOf, testConnection, describeDriveError, publicStatus,
  cleanDriveLink, cleanPhotoLinks, resetTokenCache, safeName, TEST_PIXEL,
};
