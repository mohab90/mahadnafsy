'use strict';
// Plan item 1.4: one secret signs the links the site sends, and with none set nothing is signed with a word written in the code.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { linkSigningSecret } = require('../lib/linkSigningSecret');

function withEnv(env, fn) {
  const keep = { JWT_SECRET: process.env.JWT_SECRET, AUTH_SECRET: process.env.AUTH_SECRET, JWT_SECRET_FILE: process.env.JWT_SECRET_FILE };
  for (const k of Object.keys(keep)) delete process.env[k];
  Object.assign(process.env, env);
  try { return fn(); } finally {
    for (const [k, v] of Object.entries(keep)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  }
}

test('JWT_SECRET signs, as it did, so links already sent still open', () => {
  assert.equal(withEnv({ JWT_SECRET: 'a-jwt', AUTH_SECRET: 'an-auth' }, linkSigningSecret), 'a-jwt');
  assert.equal(withEnv({ AUTH_SECRET: 'an-auth' }, linkSigningSecret), 'an-auth');
});

test('with no secret at all it refuses, rather than sign with a known word', () => {
  assert.throws(() => withEnv({}, linkSigningSecret), /JWT_SECRET is not set/);
});

test('no module keeps its own copy with a word to fall back to', () => {
  const lib = path.join(__dirname, '..', 'lib');
  for (const file of ['enquiryToken.js', 'liveStreams.js', 'selfRating.js', 'consultationRating.js']) {
    const src = fs.readFileSync(path.join(lib, file), 'utf8');
    assert.match(src, /require\('\.\/linkSigningSecret'\)/, file);
    assert.doesNotMatch(src, /\|\| 'mahad-[a-z-]+'/, file);
  }
});
