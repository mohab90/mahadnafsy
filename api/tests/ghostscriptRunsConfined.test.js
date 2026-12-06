'use strict';
// 6 Dec 2026 review (S5): Ghostscript reads PDFs a member of staff uploaded, and it has had holes that run code even under -dSAFER. On Linux it runs with its memory
// capped and, under root, as nobody, in a folder of its own; a squeeze that fails keeps the upload as it was and leaves nothing behind.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { squeezePdf, _testing } = require('../lib/courseMediaDrive');

test('on Linux under root: nobody, its memory capped; not root: capped only; elsewhere or without the tools: as it is', () => {
  const { confinedCommand } = _testing;
  const tools = { prlimit: '/usr/bin/prlimit', setpriv: '/usr/bin/setpriv' };
  const [file, argv] = confinedCommand('gs', ['-dSAFER', 'in.pdf'], { platform: 'linux', uid: 0, ...tools });
  assert.equal(file, '/usr/bin/setpriv');
  assert.deepEqual(argv, ['--reuid=65534', '--regid=65534', '--clear-groups', '--', '/usr/bin/prlimit', `--as=${2 * 1024 ** 3}`, '--', 'gs', '-dSAFER', 'in.pdf']);
  assert.deepEqual(confinedCommand('gs', ['x'], { platform: 'linux', uid: 1000, ...tools }), ['/usr/bin/prlimit', [`--as=${2 * 1024 ** 3}`, '--', 'gs', 'x']]);
  assert.deepEqual(confinedCommand('gs', ['x'], { platform: 'linux', uid: 0, prlimit: null, setpriv: null }), ['gs', ['x']]);
  assert.deepEqual(confinedCommand('gswin64c', ['x'], { platform: 'win32', uid: undefined, ...tools }), ['gswin64c', ['x']]);
});

test('a squeeze that fails keeps the upload as it was and leaves no work folder behind', async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'squeeze-test-'));
  const work = path.join(dir, 'tmp'); fs.mkdirSync(work);
  const saved = { TMP: process.env.TMP, TEMP: process.env.TEMP, TMPDIR: process.env.TMPDIR };
  process.env.TMP = process.env.TEMP = process.env.TMPDIR = work;
  const pdf = path.join(dir, 'a.pdf');
  fs.writeFileSync(pdf, '%PDF-1.4 the upload');
  _testing.setGhostscript(path.join(dir, 'no-such-ghostscript'));
  const result = await squeezePdf(pdf);
  _testing.reset();
  for (const [key, value] of Object.entries(saved)) { if (value === undefined) delete process.env[key]; else process.env[key] = value; }
  assert.deepEqual(result, { size: 19, originalSize: 19, squeezed: false });
  assert.equal(fs.readFileSync(pdf, 'utf8'), '%PDF-1.4 the upload');
  assert.deepEqual(fs.readdirSync(work), [], 'the work folder is gone');
  fs.rmSync(dir, { recursive: true, force: true });
});
