'use strict';
/**
 * 7 Dec 2026 review (A1): a login (a users row) is made in about ten places, and the S1 hole of 6 Dec was the newest of them written without the
 * staff-email guard. Each place is listed here with why it may make one: a client path refuses an address that is staff's (lib/staffEmailGuard.js,
 * or its own staff check), a staff path makes the staff login itself, and a path that writes no email cannot take one. A new place, or a client
 * path that drops its guard, fails here before it ships.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const API = path.join(__dirname, '..');
const MAKES_LOGIN = /INSERT\s+(?:IGNORE\s+)?INTO\s+users\b/;
const GUARDED = text => text.includes('staffOwnsEmail(') || /FROM staff WHERE tenant_id=\? AND LOWER\(TRIM\(email\)\)/.test(text);

const PLACES = {
  'routes/admin/leads/convert.js': 'client', // a lead made a client
  'routes/admin/subscribers.js': 'client', // the client form, the welcome
  'routes/auth/adminCredentials.js': 'client', // a client's sign-in edited by staff
  'routes/auth/registration.js': 'client', // the site's own sign-up
  'routes/auth/siteActivation.js': 'client', // the activation link (S1)
  'routes/auth/passwordReset.js': 'client', // a reset for a proven address only
  'routes/auth/staffAccounts.js': 'staff', // the staff accounts screen
  'routes/hr/talent.js': 'staff', // a hire's login
  'routes/misc/admincfg.js': 'staff', // the owner's own account
  'lib/whatsappOtp.js': 'no-email', // a phone sign-in writes email NULL
};

function filesUnder(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === 'node_modules' ? [] : filesUnder(full);
    return entry.name.endsWith('.js') ? [full] : [];
  });
}

test('a login is made only in the places listed, each for its reason', () => {
  const found = [...filesUnder(path.join(API, 'routes')), ...filesUnder(path.join(API, 'lib'))]
    .filter(file => MAKES_LOGIN.test(fs.readFileSync(file, 'utf8')))
    .map(file => path.relative(API, file).split(path.sep).join('/'))
    .sort();
  const listed = Object.keys(PLACES).filter(place => !place.startsWith('routes/auth/passwordReset')).sort();
  for (const place of found) assert.ok(PLACES[place], `${place} makes a login and is not listed: guard it against staff emails and list it here`);
  for (const place of listed) assert.ok(found.includes(place), `${place} no longer makes a login: take it off the list`);
});

test('every client path refuses an address that is staff\'s', () => {
  for (const [place, kind] of Object.entries(PLACES)) {
    if (kind !== 'client') continue;
    const text = fs.readFileSync(path.join(API, place), 'utf8');
    if (place === 'routes/auth/passwordReset.js') {
      assert.match(text, /email_unverified = 0/, 'a reset reaches a proven address only');
      continue;
    }
    assert.ok(GUARDED(text), `${place} makes a client login without the staff-email guard`);
  }
});

test('the phone sign-in writes no email on the login it makes', () => {
  assert.match(fs.readFileSync(path.join(API, 'lib/whatsappOtp.js'), 'utf8'), /VALUES \(\?,\?, NULL, \?, NOW\(\)/);
});
