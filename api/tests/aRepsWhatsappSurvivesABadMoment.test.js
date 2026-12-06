'use strict';
// 1 Dec 2026, production: «failed to decrypt message», «transaction failed, rolling back», «stream errored out» of the linked WhatsApps. Two connections on one set of
// keys, a key file read as absent when it could not be read, a process that exited before its keys were written, a link erased on an unknown stream error.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

process.env.JWT_SECRET = process.env.JWT_SECRET || 'unit-test-jwt-secret-0123456789abcdef';
process.env.WA_WEB_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'wa-web-'));
const root = process.env.WA_WEB_DATA_DIR;
const stub = (rel, exports) => { const file = require.resolve(rel); require.cache[file] = { id: file, filename: file, loaded: true, exports }; };
const stored = { body: 'النص اللي اتبعت' };
stub('../lib/db', { pool: { query: async sql => [/FROM wa_web_messages/.test(sql) ? [stored] : []], getConnection: async () => { throw new Error('no db'); } } });
const { flushed, useSealedAuthState } = require('../lib/whatsappWebAuthState');
const store = require('../lib/whatsappWebStore');
const pieces = { BufferJSON: { replacer: (k, v) => v, reviver: (k, v) => v }, initAuthCreds: () => ({ fresh: true }), proto: { Message: { AppStateSyncKeyData: { fromObject: v => v } } } };

test('a key file that cannot be read is not an absent key: no new identity is made over it', async () => {
  const dir = path.join(root, 'unreadable');
  fs.mkdirSync(path.join(dir, 'creds.json'), { recursive: true }); // reading a folder fails with EISDIR, as EMFILE or EIO would
  await assert.rejects(useSealedAuthState(dir, pieces), error => error.code !== 'ENOENT');
  const { state } = await useSealedAuthState(path.join(root, 'new'), pieces);
  assert.deepEqual(state.creds, { fresh: true }, 'a folder with no creds is a new link');
  fs.mkdirSync(path.join(root, 'new', 'session-x.json'));
  await assert.rejects(state.keys.get('session', ['x']));
  assert.deepEqual(await state.keys.get('session', ['absent']), { absent: null });
});

test('the keys a write was begun for are on the disk once flushed', async () => {
  const { state } = await useSealedAuthState(path.join(root, 'flush'), pieces);
  void state.keys.set({ session: { a: { n: 1 }, b: { n: 2 } } });
  await flushed();
  assert.deepEqual(await state.keys.get('session', ['a', 'b']), { a: { n: 1 }, b: { n: 2 } });
});

test('a phone that asks for a text again gets it from the database', async () => {
  assert.deepEqual(await store.sentText('t', 's', { id: 'm1' }), { conversation: 'النص اللي اتبعت' });
  stored.body = null;
  assert.equal(await store.sentText('t', 's', { id: 'm1' }), undefined);
});

test('two asks to connect share one connection; an unknown stream error keeps the link, and only an unlink forgets it', async t => {
  const wa = require('../lib/whatsappWeb');
  const made = [];
  const reason = { loggedOut: 401, badSession: 500, restartRequired: 515 };
  wa._testing.useLibrary({
    ...pieces, DisconnectReason: reason, Browsers: { ubuntu: () => [] },
    default: config => { const handlers = {}; made.push({ config, handlers }); return { ev: { on: (name, fn) => { handlers[name] = fn; } }, end() { this.ended = true; } }; },
  });
  wa._testing.attach('t', 'other', { end() {} });
  t.after(() => wa._testing.reset());
  const dir = path.join(root, 't', 'rep');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'creds.json'), JSON.stringify({ me: { id: '1' }, registered: true }));
  const [a, b] = await Promise.all([wa.connect('t', 'rep'), wa.connect('t', 'rep')]);
  assert.equal(made.length, 1, 'one set of keys, one connection');
  assert.deepEqual(a, b);
  assert.equal(typeof made[0].config.getMessage, 'function');

  const close = statusCode => made[0].handlers['connection.update']({ connection: 'close', lastDisconnect: { error: { output: { statusCode } } } });
  await close(reason.badSession);
  assert.ok(fs.existsSync(path.join(dir, 'creds.json')), 'the link keys are kept');
  wa._testing.reset();
  wa._testing.attach('t', 'other', { end() {} });
  made.length = 0;
  await wa.connect('t', 'rep');
  await close(reason.loggedOut);
  assert.ok(!fs.existsSync(dir), 'unlinked from the phone: forgotten');
});

// 6 Dec 2026, the owner: «ليه مش بيظهر الكود ؟» — WhatsApp refused the old library (405) before any code, and the rep only saw the button come back.
test('a connection WhatsApp refuses before any code tells the rep why; codes that ran out unscanned say nothing', async t => {
  const wa = require('../lib/whatsappWeb');
  const made = [];
  wa._testing.useLibrary({
    ...pieces, DisconnectReason: { loggedOut: 401, badSession: 500, restartRequired: 515 }, Browsers: { ubuntu: () => [] },
    default: config => { const handlers = {}; made.push({ config, handlers }); return { ev: { on: (name, fn) => { handlers[name] = fn; } }, end() {} }; },
  });
  wa._testing.attach('t', 'other', { end() {} });
  t.after(() => wa._testing.reset());
  const update = u => made.at(-1).handlers['connection.update'](u);
  await wa.connect('t', 'fresh');
  await update({ connection: 'close', lastDisconnect: { error: { output: { statusCode: 405 } } } });
  let state = await wa.getState('t', 'fresh');
  assert.equal(state.status, 'disconnected');
  assert.match(state.lastError, /واتساب رفض الاتصال.*405/);
  await wa.connect('t', 'fresh');
  await update({ qr: 'code-1' });
  assert.equal((await wa.getState('t', 'fresh')).status, 'linking');
  await update({ connection: 'close', lastDisconnect: { error: { output: { statusCode: 408 } } } });
  state = await wa.getState('t', 'fresh');
  assert.equal(state.status, 'disconnected');
  assert.equal(state.lastError, null);
});

test('stopping closes the connections without logging out', async () => {
  const wa = require('../lib/whatsappWeb');
  const calls = [];
  wa._testing.attach('t', 'rep', { end: () => calls.push('end'), logout: async () => calls.push('logout') });
  await wa.stopWhatsappWeb();
  assert.deepEqual(calls, ['end']);
  assert.equal(wa.isOwner(), false);
});
