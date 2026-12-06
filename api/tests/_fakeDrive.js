'use strict';
/**
 * A stand-in for Google's token endpoint and Drive v3, for the integration tests and the lab
 * (lib/googleDrive.js follows GOOGLE_DRIVE_FAKE_URL outside production). It behaves the way
 * Google answers in the cases the owner may meet:
 *   - a service account's JWT is checked against ITS public key: another key → 400 invalid_grant;
 *   - a folder not shared with the caller → 404 notFound, shared as reader → 403 insufficientFilePermissions;
 *   - a service account uploading into a PERSONAL My Drive folder → 403 storageQuotaExceeded
 *     («Service Accounts do not have storage quota»), as Google documents;
 *   - a full Drive → 403 storageQuotaExceeded for anyone.
 * Files are kept in memory; a read gives back the same bytes.
 *
 * Lab: node api/tests/_fakeDrive.js --port 4599 --write-env <file>   writes the GOOGLE_* lines to use,
 * and POST /__state {"folder":{"shared":false}} changes the folder's case while it runs.
 */
const http = require('node:http');
const crypto = require('node:crypto');

const FOLDER_ID = '1FakeDriveFolder0000001';
const SA_EMAIL = 'uploader@mahad-photos.iam.gserviceaccount.com';

function newKeyPair() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', { modulusLength: 2048 });
  return { pem: privateKey.export({ type: 'pkcs8', format: 'pem' }), publicKey };
}

function googleError(res, status, reason, message) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ error: { code: status, message, errors: [{ domain: 'global', reason, message }] } }));
}

function json(res, status, body) {
  res.writeHead(status, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

/** The metadata and the bytes of a multipart/related upload. */
function parseMultipart(body, contentType) {
  const boundary = /boundary=([^;]+)/.exec(String(contentType || ''))?.[1];
  if (!boundary) return null;
  const marker = Buffer.from(`--${boundary}`);
  const first = body.indexOf(marker);
  const second = body.indexOf(marker, first + marker.length);
  const end = body.indexOf(Buffer.from(`\r\n--${boundary}--`));
  if (first < 0 || second < 0 || end < 0) return null;
  const headerEnd = (from) => body.indexOf(Buffer.from('\r\n\r\n'), from) + 4;
  const metaStart = headerEnd(first);
  const metadata = JSON.parse(body.subarray(metaStart, second - 2).toString('utf8'));
  const dataStart = headerEnd(second);
  return { metadata, data: body.subarray(dataStart, end) };
}

/**
 * Start the fake. `serviceAccount: { email, publicKey }`, `oauth: { clientId, clientSecret, refreshToken }`;
 * `state.folder` is the one folder: { id, name, shared, role: 'writer'|'reader', personal, sharedDrive }.
 */
async function startFakeDrive({ port = 0, serviceAccount = null, oauth = null, folder = {} } = {}) {
  const state = {
    folder: { id: FOLDER_ID, name: 'صور العملاء', shared: true, role: 'writer', personal: false, sharedDrive: true, ...folder },
    driveFull: false,
    apiDisabled: false,
  };
  const tokens = new Map();
  const files = new Map();
  const uploads = new Map();
  const calls = [];

  function caller(req) {
    const token = String(req.headers.authorization || '').replace(/^Bearer /, '');
    return tokens.get(token) || null;
  }

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://fake');
    const body = await readBody(req);
    calls.push({ method: req.method, path: url.pathname });
    try {
      if (req.method === 'POST' && url.pathname === '/__state') {
        const change = JSON.parse(body.toString('utf8') || '{}');
        if (change.folder) Object.assign(state.folder, change.folder);
        for (const key of ['driveFull', 'apiDisabled']) if (key in change) state[key] = Boolean(change[key]);
        return json(res, 200, state);
      }
      if (req.method === 'POST' && url.pathname === '/token') {
        const form = new URLSearchParams(body.toString('utf8'));
        if (form.get('grant_type') === 'refresh_token') {
          if (!oauth || form.get('client_id') !== oauth.clientId || form.get('client_secret') !== oauth.clientSecret) {
            return json(res, 401, { error: 'invalid_client', error_description: 'The OAuth client was not found.' });
          }
          if (form.get('refresh_token') !== oauth.refreshToken) return json(res, 400, { error: 'invalid_grant', error_description: 'Token has been expired or revoked.' });
          const token = `ya29.fake-${crypto.randomBytes(8).toString('hex')}`;
          tokens.set(token, { mode: 'oauth' });
          return json(res, 200, { access_token: token, expires_in: 3599, token_type: 'Bearer' });
        }
        const [header, claims, signature] = String(form.get('assertion') || '').split('.');
        let payload = {};
        try { payload = JSON.parse(Buffer.from(claims, 'base64url').toString('utf8')); } catch { /* checked below */ }
        const signed = serviceAccount && payload.iss === serviceAccount.email && signature
          && crypto.createVerify('RSA-SHA256').update(`${header}.${claims}`).verify(serviceAccount.publicKey, Buffer.from(signature, 'base64url'));
        if (!signed) return json(res, 400, { error: 'invalid_grant', error_description: 'Invalid JWT Signature.' });
        const token = `ya29.fake-${crypto.randomBytes(8).toString('hex')}`;
        tokens.set(token, { mode: 'service_account' });
        return json(res, 200, { access_token: token, expires_in: 3599, token_type: 'Bearer' });
      }

      const who = caller(req);
      if (!who) return googleError(res, 401, 'authError', 'Invalid Credentials');
      if (state.apiDisabled) return googleError(res, 403, 'accessNotConfigured', 'Google Drive API has not been used in project 1 before or it is disabled.');
      const { folder } = state;
      const folderVisible = folder.shared;

      // A resumable upload: the metadata opens a session, the bytes follow to its address (lib/googleDrive.js uploadFile, a file over 4 MB).
      if (req.method === 'POST' && url.pathname === '/upload/drive/v3/files' && url.searchParams.get('uploadType') === 'resumable') {
        const metadata = JSON.parse(body.toString('utf8') || '{}');
        if ((metadata.parents || [])[0] !== folder.id || !folderVisible) return googleError(res, 404, 'notFound', 'File not found.');
        const session = crypto.randomBytes(8).toString('hex');
        uploads.set(session, { metadata, mimeType: req.headers['x-upload-content-type'] });
        res.writeHead(200, { Location: `http://${req.headers.host}/upload/drive/v3/files?uploadType=resumable&upload_id=${session}` });
        return res.end();
      }
      if (req.method === 'PUT' && url.pathname === '/upload/drive/v3/files' && uploads.has(url.searchParams.get('upload_id'))) {
        const { metadata, mimeType } = uploads.get(url.searchParams.get('upload_id'));
        uploads.delete(url.searchParams.get('upload_id'));
        const id = `1Fk${crypto.randomBytes(14).toString('hex')}`;
        files.set(id, { id, name: metadata.name, parent: folder.id, mimeType, data: body, trashed: false, by: who.mode });
        return json(res, 200, { id, name: metadata.name, webViewLink: `https://drive.google.com/file/d/${id}/view?usp=drivesdk` });
      }
      if (req.method === 'POST' && url.pathname === '/upload/drive/v3/files') {
        const parsed = parseMultipart(body, req.headers['content-type']);
        if (!parsed) return googleError(res, 400, 'badRequest', 'Malformed multipart body.');
        const parent = (parsed.metadata.parents || [])[0];
        if (parent !== folder.id || !folderVisible) return googleError(res, 404, 'notFound', `File not found: ${parent}.`);
        if (folder.role !== 'writer') return googleError(res, 403, 'insufficientFilePermissions', 'The user does not have sufficient permissions for this file.');
        if (who.mode === 'service_account' && folder.personal) {
          return googleError(res, 403, 'storageQuotaExceeded', 'Service Accounts do not have storage quota. Leverage shared drives (https://developers.google.com/workspace/drive/api/guides/about-shareddrives), or use OAuth delegation instead.');
        }
        if (state.driveFull) return googleError(res, 403, 'storageQuotaExceeded', "The user's Drive storage quota has been exceeded.");
        const id = `1Fk${crypto.randomBytes(14).toString('hex')}`;
        files.set(id, { id, name: parsed.metadata.name, parent, mimeType: req.headers['content-type'], data: parsed.data, trashed: false, by: who.mode });
        return json(res, 200, { id, name: parsed.metadata.name, webViewLink: `https://drive.google.com/file/d/${id}/view?usp=drivesdk` });
      }

      const match = /^\/drive\/v3\/files\/([^/]+)$/.exec(url.pathname);
      if (match) {
        const id = decodeURIComponent(match[1]);
        if (id === folder.id) {
          if (!folderVisible) return googleError(res, 404, 'notFound', `File not found: ${id}.`);
          return json(res, 200, {
            id, name: folder.name, mimeType: folder.mimeType || 'application/vnd.google-apps.folder', trashed: Boolean(folder.trashed),
            ...(folder.sharedDrive && !folder.personal ? { driveId: '0AFakeSharedDrive' } : {}),
            capabilities: { canAddChildren: folder.role === 'writer' },
          });
        }
        const file = files.get(id);
        if (!file) return googleError(res, 404, 'notFound', `File not found: ${id}.`);
        if (req.method === 'PATCH') {
          Object.assign(file, JSON.parse(body.toString('utf8') || '{}'));
          return json(res, 200, { id, trashed: file.trashed });
        }
        if (url.searchParams.get('alt') === 'media') {
          res.writeHead(200, { 'Content-Type': 'application/octet-stream' });
          return res.end(file.data);
        }
        return json(res, 200, { id, name: file.name, trashed: file.trashed });
      }
      return googleError(res, 404, 'notFound', 'Not found');
    } catch (error) {
      return googleError(res, 500, 'backendError', error.message);
    }
  });
  await new Promise(resolve => server.listen(port, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  return {
    url, state, files, calls,
    close: () => new Promise(resolve => server.close(resolve)),
  };
}

module.exports = { startFakeDrive, newKeyPair, FOLDER_ID, SA_EMAIL };

if (require.main === module) {
  const arg = name => { const at = process.argv.indexOf(`--${name}`); return at > 0 ? process.argv[at + 1] : null; };
  const { pem, publicKey } = newKeyPair();
  startFakeDrive({ port: Number(arg('port') || 4599), serviceAccount: { email: SA_EMAIL, publicKey } }).then(fake => {
    const lines = [
      `GOOGLE_DRIVE_FAKE_URL=${fake.url}`,
      `GOOGLE_SERVICE_ACCOUNT_EMAIL=${SA_EMAIL}`,
      `GOOGLE_PRIVATE_KEY=${pem.replace(/\n/g, '\\n')}`,
      `GOOGLE_DRIVE_FOLDER_ID=${FOLDER_ID}`,
    ].join('\n');
    if (arg('write-env')) require('node:fs').writeFileSync(arg('write-env'), `${lines}\n`);
    console.log(`fake Google Drive on ${fake.url}`);
  });
}
