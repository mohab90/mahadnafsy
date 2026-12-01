'use strict';

// Pictures, files and voice notes from the team inbox (WhatsApp Cloud API, Messenger/Instagram) and from «واتسابي» (26 Nov 2026,
// «ليه مش بقدر ابعت صور او فويس من داخله سواء عليه او واتسابي»). The inbox could only send text; واتسابي could send a picture or a
// document but no voice note, no audio, no video. A file arrives from the screen as base64 (the signed-in body limit is 10 MB, so a file
// is capped at 7 MB); a recorded voice note is converted to what WhatsApp plays as a voice message (Ogg/Opus) or to MP3 for Messenger,
// with ffmpeg on the server.

const { spawn } = require('node:child_process');
const logger = require('./logger');

const { GRAPH } = require('./metaGraph');
const MAX_BYTES = 7 * 1024 * 1024;
const KINDS = {
  image: ['image/jpeg', 'image/png', 'image/webp'],
  video: ['video/mp4', 'video/3gpp', 'video/quicktime'],
  audio: ['audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/amr', 'audio/webm', 'audio/x-m4a', 'audio/wav'],
  document: ['application/pdf', 'text/plain', 'application/msword', 'application/vnd.ms-excel', 'application/vnd.ms-powerpoint',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.openxmlformats-officedocument.presentationml.presentation'],
};
const LABEL = { image: '🖼️ صورة', video: '🎬 فيديو', audio: '🎤 رسالة صوتية', document: '📎 ملف' };

const refuse = message => Object.assign(new Error(message), { statusCode: 400 });

/** The file the screen sent, checked: its kind, its bytes, a safe name. `voice` marks a recorded voice note. */
function readMedia(media) {
  if (!media || typeof media !== 'object') return null;
  const mimeType = String(media.mimeType || '').toLowerCase().split(';')[0].trim();
  const kind = Object.keys(KINDS).find(key => KINDS[key].includes(mimeType));
  if (!kind) throw refuse('نوع الملف ده مش مسموح — صورة أو فيديو أو صوت أو PDF أو ملف مكتبي');
  const buffer = Buffer.from(String(media.base64 || ''), 'base64');
  if (!buffer.length) throw refuse('الملف فاضي');
  if (buffer.length > MAX_BYTES) throw refuse('الملف أكبر من 7 ميجا');
  const fileName = Array.from(String(media.fileName || 'file'), ch => (ch === '/' || ch === '\\' || ch.charCodeAt(0) < 32 ? '_' : ch)).join('').slice(0, 120) || 'file';
  return { kind, mimeType, buffer, fileName, voice: kind === 'audio' && media.voice === true };
}

/** What the conversation shows for a file sent from it. */
const mediaLabel = (file, caption) => [file.voice ? '🎤 رسالة صوتية' : `${LABEL[file.kind]}${file.kind === 'document' ? `: ${file.fileName}` : ''}`, caption].filter(Boolean).join(' — ');

/** Converts audio with ffmpeg (stdin → stdout). Refuses in Arabic when the server has no ffmpeg. */
function convertAudio(buffer, target) {
  const args = target === 'ogg'
    ? ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-vn', '-ac', '1', '-ar', '48000', '-c:a', 'libopus', '-b:a', '32k', '-f', 'ogg', 'pipe:1']
    : ['-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-vn', '-ac', '1', '-c:a', 'libmp3lame', '-b:a', '64k', '-f', 'mp3', 'pipe:1'];
  return new Promise((resolve, reject) => {
    let child;
    try { child = spawn(process.env.FFMPEG_PATH || 'ffmpeg', args, { stdio: ['pipe', 'pipe', 'pipe'] }); } catch (error) { reject(error); return; }
    const out = [];
    let err = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), 30_000);
    child.stdout.on('data', chunk => out.push(chunk));
    child.stderr.on('data', chunk => { err += chunk; });
    child.on('error', error => { clearTimeout(timer); reject(error.code === 'ENOENT' ? refuse('تحويل الرسايل الصوتية مش متاح على السيرفر لسه') : error); });
    child.on('close', code => {
      clearTimeout(timer);
      if (code === 0 && out.length) resolve(Buffer.concat(out));
      else { logger.warn('[inbox-media] audio conversion failed', { code, err: err.slice(0, 200) }); reject(refuse('تعذّر تجهيز الرسالة الصوتية — جرّب تسجلها تاني')); }
    });
    child.stdin.on('error', () => {});
    child.stdin.end(buffer);
  });
}

const WHATSAPP_AUDIO = ['audio/ogg', 'audio/mpeg', 'audio/mp4', 'audio/aac', 'audio/amr'];
/**
 * Audio WhatsApp takes. Ogg/Opus goes as it is — the screen repacks a Chrome recording into it (admin/lib/webmOpusToOgg.ts) and it plays as
 * a voice message. A voice note in another format (Safari's MP4) is converted to Ogg when the server has ffmpeg, else sent as it is (WhatsApp
 * plays it as audio). Only a format WhatsApp refuses (WebM) has to be converted, and is refused in Arabic when it cannot be.
 */
async function forWhatsApp(file) {
  if (file.kind !== 'audio' || file.mimeType === 'audio/ogg') return file;
  const toOgg = async () => ({ ...file, buffer: await convertAudio(file.buffer, 'ogg'), mimeType: 'audio/ogg', fileName: 'voice.ogg' });
  if (!WHATSAPP_AUDIO.includes(file.mimeType)) return toOgg();
  return file.voice ? toOgg().catch(() => file) : file;
}

/** Audio for Messenger: MP3 when the server can convert it, else as recorded. */
async function forMessenger(file) {
  if (file.kind !== 'audio' || file.mimeType === 'audio/mpeg') return file;
  return convertAudio(file.buffer, 'mp3').then(buffer => ({ ...file, buffer, mimeType: 'audio/mpeg', fileName: 'voice.mp3' }), () => file);
}

const blobOf = file => new Blob([file.buffer], { type: file.mimeType });

/** Uploads to the number's media store, then sends it; `caption` rides on pictures, videos and documents. */
async function sendWhatsAppMedia(to, file, caption, credentials) {
  const token = credentials?.metaToken;
  const phoneId = credentials?.metaPhoneId;
  if (!token || !phoneId) return { ok: false, provider: 'meta', reason: 'not_configured' };
  const ready = await forWhatsApp(file);
  const form = new FormData();
  form.append('messaging_product', 'whatsapp');
  form.append('type', ready.mimeType);
  form.append('file', blobOf(ready), ready.fileName);
  const upload = await fetch(`${GRAPH}/${phoneId}/media`, { method: 'POST', headers: { Authorization: `Bearer ${token}` }, body: form, signal: AbortSignal.timeout(60_000) });
  const uploaded = await upload.json().catch(() => ({}));
  if (!upload.ok || !uploaded.id) { logger.warn('[inbox-media] WhatsApp upload refused', uploaded?.error || uploaded); return { ok: false, provider: 'meta', reason: uploaded }; }
  const body = { id: uploaded.id };
  if (caption && ready.kind !== 'audio') body.caption = String(caption).slice(0, 1024);
  if (ready.kind === 'document') body.filename = ready.fileName;
  const res = await fetch(`${GRAPH}/${phoneId}/messages`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ messaging_product: 'whatsapp', to, type: ready.kind, [ready.kind]: body }),
    signal: AbortSignal.timeout(30_000),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { logger.warn('[inbox-media] WhatsApp send refused', data?.error || data); return { ok: false, provider: 'meta', reason: data }; }
  return { ok: true, provider: 'meta', idMessage: data.messages?.[0]?.id || null };
}

/** Sends a file to a Messenger/Instagram user inside the reply window (one request, the file attached). */
async function sendMessengerMedia(psid, file, credentials, options = {}) {
  const token = credentials?.pageAccessToken || credentials?.accessToken;
  if (!token) return { ok: false, provider: 'messenger', reason: 'not_configured' };
  const ready = await forMessenger(file);
  return require('./messenger').sendTakingThread(psid, credentials, () => postMessengerMedia(psid, ready, token, options));
}

async function postMessengerMedia(psid, ready, token, { humanAgent = false } = {}) {
  const form = new FormData();
  form.append('recipient', JSON.stringify({ id: psid }));
  form.append('messaging_type', humanAgent ? 'MESSAGE_TAG' : 'RESPONSE');
  if (humanAgent) form.append('tag', 'HUMAN_AGENT');
  form.append('message', JSON.stringify({ attachment: { type: ready.kind === 'document' ? 'file' : ready.kind, payload: { is_reusable: false } } }));
  form.append('filedata', blobOf(ready), ready.fileName);
  const res = await fetch(`${GRAPH}/me/messages?access_token=${encodeURIComponent(token)}`, { method: 'POST', body: form, signal: AbortSignal.timeout(60_000) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) { logger.warn('[inbox-media] Messenger send refused', data?.error || data); return { ok: false, provider: 'messenger', reason: data }; }
  return { ok: true, provider: 'messenger', idMessage: data.message_id || null };
}

module.exports = { readMedia, mediaLabel, convertAudio, forWhatsApp, sendWhatsAppMedia, sendMessengerMedia, MAX_BYTES };
