'use strict';
/**
 * lib/inboxMedia.js (26 Nov 2026, «مش بقدر ابعت صور او فويس من داخله سواء عليه او واتسابي»): a file from the inbox or واتسابي is checked
 * (kind, size, name), uploaded to the number's media store and sent as its own kind on WhatsApp, attached in one request on Messenger, and
 * a voice note that cannot be converted is refused in Arabic rather than sent as something WhatsApp will not play.
 */
const { test, afterEach } = require('node:test');
const assert = require('node:assert/strict');

process.env.FFMPEG_PATH = 'ffmpeg-not-installed-here-test';
const media = require('../lib/inboxMedia');

const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64');
const realFetch = global.fetch;
afterEach(() => { global.fetch = realFetch; });

test('a file is read with its kind and a safe name; anything else is refused in Arabic', () => {
  const file = media.readMedia({ fileName: '../../etc/صورة.png', mimeType: 'image/png', base64: PNG });
  assert.equal(file.kind, 'image');
  assert.ok(!file.fileName.includes('/'));
  assert.equal(media.readMedia({ fileName: 'v.webm', mimeType: 'audio/webm;codecs=opus', base64: PNG, voice: true }).voice, true);
  assert.equal(media.readMedia(null), null);
  assert.throws(() => media.readMedia({ fileName: 'x.exe', mimeType: 'application/x-msdownload', base64: PNG }), /نوع الملف/);
  assert.throws(() => media.readMedia({ fileName: 'a.png', mimeType: 'image/png', base64: '' }), /فاضي/);
  assert.throws(() => media.readMedia({ fileName: 'a.png', mimeType: 'image/png', base64: Buffer.alloc(media.MAX_BYTES + 1).toString('base64') }), /7 ميجا/);
});

test('the conversation shows what was sent', () => {
  assert.equal(media.mediaLabel({ kind: 'image', fileName: 'a.png' }, 'بص هنا'), '🖼️ صورة — بص هنا');
  assert.equal(media.mediaLabel({ kind: 'document', fileName: 'منهج.pdf' }, ''), '📎 ملف: منهج.pdf');
  assert.equal(media.mediaLabel({ kind: 'audio', voice: true }, ''), '🎤 رسالة صوتية');
});

test('WhatsApp: the file is uploaded to the number, then sent as a picture with its caption', async () => {
  const calls = [];
  global.fetch = async (url, init) => {
    calls.push({ url: String(url), init });
    if (String(url).endsWith('/media')) return { ok: true, json: async () => ({ id: 'media-1' }) };
    return { ok: true, json: async () => ({ messages: [{ id: 'wamid.1' }] }) };
  };
  const file = media.readMedia({ fileName: 'a.png', mimeType: 'image/png', base64: PNG });
  const result = await media.sendWhatsAppMedia('201015559001', file, 'بص هنا', { metaToken: 't', metaPhoneId: 'pn-1' });
  assert.deepEqual(result, { ok: true, provider: 'meta', idMessage: 'wamid.1' });
  assert.match(calls[0].url, /\/pn-1\/media$/);
  assert.ok(calls[0].init.body instanceof FormData);
  const sent = JSON.parse(calls[1].init.body);
  assert.deepEqual(sent, { messaging_product: 'whatsapp', to: '201015559001', type: 'image', image: { id: 'media-1', caption: 'بص هنا' } });
  assert.equal((await media.sendWhatsAppMedia('2010', file, '', {})).reason, 'not_configured');
});

test('Messenger: the file goes attached in one request, as a «file» for a document', async () => {
  let form = null;
  global.fetch = async (url, init) => { form = init.body; return { ok: true, json: async () => ({ message_id: 'm.1' }) }; };
  const file = media.readMedia({ fileName: 'منهج.pdf', mimeType: 'application/pdf', base64: PNG });
  assert.deepEqual(await media.sendMessengerMedia('psid-1', file, { pageAccessToken: 'p' }), { ok: true, provider: 'messenger', idMessage: 'm.1' });
  assert.equal(JSON.parse(form.get('message')).attachment.type, 'file');
  assert.equal(JSON.parse(form.get('recipient')).id, 'psid-1');
});

test('a voice note the server cannot convert is refused in Arabic, never sent as audio WhatsApp will not play', async () => {
  const note = media.readMedia({ fileName: 'voice.webm', mimeType: 'audio/webm', base64: PNG, voice: true });
  await assert.rejects(media.forWhatsApp(note), /الرسايل الصوتية/);
  const mp3 = media.readMedia({ fileName: 'song.mp3', mimeType: 'audio/mpeg', base64: PNG });
  assert.equal(await media.forWhatsApp(mp3), mp3, 'audio WhatsApp plays goes as it is');
});
