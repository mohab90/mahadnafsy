#!/usr/bin/env node
'use strict';

// Connect the institute's OWN Google account (a personal Gmail) to the system, for the client
// photos (docs/GOOGLE_DRIVE_SETUP_AR.md, «الطريقة ب»). A service account cannot store files in a
// personal Drive — Google: «Service accounts don't have storage quota and can't own any files» —
// so on a personal Gmail the system uploads as the account itself, with a refresh token.
//
//   node api/tools/google-drive-connect.cjs --client-json <client_secret_….json>
//   node api/tools/google-drive-connect.cjs --client-id <id> --client-secret <secret>
//
// Run it on a computer with a browser. It prints a Google address: open it, sign in with the
// institute's Google account, press «Allow». The tool then creates the folder
// «صور العملاء — معهد الدراسات النفسية» in that Drive and prints the four lines for the server's
// .env. Scope drive.file: the system sees only the files and the folder it created, nothing else
// in that Drive. Nothing is written anywhere; the printed lines are secrets — paste them into the
// server's .env only.

const http = require('node:http');
const crypto = require('node:crypto');
const fs = require('node:fs');

const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FILES_URL = 'https://www.googleapis.com/drive/v3/files?fields=id,name,webViewLink';
// --analytics: the same consent for reading Google Analytics in the system (lib/googleAnalytics.js), and nothing of Drive.
const ANALYTICS = process.argv.includes('--analytics');
const SCOPE = ANALYTICS ? 'https://www.googleapis.com/auth/analytics.readonly' : 'https://www.googleapis.com/auth/drive.file';
const FOLDER_NAME = 'صور العملاء — معهد الدراسات النفسية';

function arg(name) {
  const at = process.argv.indexOf(`--${name}`);
  return at > 0 ? process.argv[at + 1] : null;
}

function readClient() {
  const file = arg('client-json');
  if (file) {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    const client = parsed.installed || parsed.web || {};
    return { id: client.client_id, secret: client.client_secret };
  }
  return { id: arg('client-id') || process.env.GOOGLE_OAUTH_CLIENT_ID, secret: arg('client-secret') || process.env.GOOGLE_OAUTH_CLIENT_SECRET };
}

async function main() {
  const client = readClient();
  if (!client.id || !client.secret) {
    console.error('محتاج رقم التطبيق والرقم السري: --client-json <الملف اللي نزل من Google Cloud>  أو  --client-id … --client-secret …');
    process.exit(2);
  }
  const verifier = crypto.randomBytes(48).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  const state = crypto.randomBytes(16).toString('hex');

  const server = http.createServer();
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const redirectUri = `http://127.0.0.1:${server.address().port}`;
  const consent = `${AUTH_URL}?${new URLSearchParams({
    client_id: client.id, redirect_uri: redirectUri, response_type: 'code', scope: SCOPE,
    access_type: 'offline', prompt: 'consent', state, code_challenge: challenge, code_challenge_method: 'S256',
  })}`;
  console.log('\nافتح اللينك ده في المتصفح، ادخل بحساب جوجل بتاع المعهد، واضغط «Allow»:\n');
  console.log(consent, '\n');

  const code = await new Promise((resolve, reject) => {
    server.on('request', (req, res) => {
      const url = new URL(req.url, redirectUri);
      if (!url.searchParams.has('code') && !url.searchParams.has('error')) { res.writeHead(404); res.end(); return; }
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
      if (url.searchParams.get('state') !== state || url.searchParams.get('error')) {
        res.end('<p dir="rtl">الربط ما اكتملش — ارجع للشاشة السودا.</p>');
        reject(new Error(`Google answered: ${url.searchParams.get('error') || 'a different state'}`));
        return;
      }
      res.end('<p dir="rtl" style="font:20px sans-serif">تمام ✓ — ارجع للشاشة السودا، المفاتيح هناك.</p>');
      resolve(url.searchParams.get('code'));
    });
    setTimeout(() => reject(new Error('مستنيين أكتر من 10 دقايق — شغّل الأداة تاني.')), 10 * 60_000).unref();
  });
  server.close();

  const tokenResponse = await fetch(TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code', code, redirect_uri: redirectUri,
      client_id: client.id, client_secret: client.secret, code_verifier: verifier,
    }).toString(),
  });
  const tokens = await tokenResponse.json();
  if (!tokenResponse.ok || !tokens.refresh_token) {
    throw new Error(`Google did not give a refresh token (${tokenResponse.status} ${tokens.error || ''}). Remove the app from https://myaccount.google.com/permissions and run again.`);
  }

  if (ANALYTICS) {
    console.log('\nالسطر ده سري — يتحط في ملف .env على السيرفر بس:\n');
    console.log(`GOOGLE_ANALYTICS_REFRESH_TOKEN=${tokens.refresh_token}\n`);
    return;
  }

  const folderResponse = await fetch(FILES_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${tokens.access_token}`, 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({ name: FOLDER_NAME, mimeType: 'application/vnd.google-apps.folder' }),
  });
  const folder = await folderResponse.json();
  if (!folderResponse.ok || !folder.id) throw new Error(`Could not create the folder (${folderResponse.status} ${folder.error?.message || ''}). Is the Google Drive API enabled in the project?`);

  console.log(`\nاتعمل فولدر «${FOLDER_NAME}» في درايف المعهد: ${folder.webViewLink || ''}`);
  console.log('شاركه مع الموظفين اللي محتاجين يفتحوا الصور (عرض بس).\n');
  console.log('السطور دي سرية — تتحط في ملف .env على السيرفر بس:\n');
  console.log(`GOOGLE_OAUTH_CLIENT_ID=${client.id}`);
  console.log(`GOOGLE_OAUTH_CLIENT_SECRET=${client.secret}`);
  console.log(`GOOGLE_OAUTH_REFRESH_TOKEN=${tokens.refresh_token}`);
  console.log(`GOOGLE_DRIVE_FOLDER_ID=${folder.id}\n`);
}

main().catch(error => { console.error(`\n✗ ${error.message}`); process.exit(1); });
