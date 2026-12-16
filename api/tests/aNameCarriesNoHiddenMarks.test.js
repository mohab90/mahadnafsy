'use strict';
/**
 * A name carries no hidden marks, and the client's English name passes one check before it is saved (plan item 2.3).
 *
 * A name pasted from WhatsApp, Word or a phone keyboard often brings invisible characters with it: right-to-left
 * and left-to-right marks, zero-width spaces, a no-break space. They print as nothing, but «Ahmed‎ Ali» was then not
 * an English name to the booking desk («حروف إنجليزي بس»), a triple Arabic name failed as «not Arabic letters», and
 * a name stored with them never matched the same name typed clean. Every name check now drops them first, and the
 * one place that writes the client's English name (lib/clientEnglishName.js) cleans it and refuses one that is not
 * English, whichever screen sent it.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const { checkArabicName, checkEnglishName } = require('../lib/bookingIdentity');
const { isEnglish, certificateName } = require('../lib/certificateEnglish');
const { setClientEnglishName } = require('../lib/clientEnglishName');

const RLM = '‏'; const LRM = '‎'; const ZWSP = '​'; const NBSP = ' ';

test('an Arabic triple name pasted with direction marks is a triple Arabic name, stored clean', () => {
  const r = checkArabicName(`${RLM}محمد أحمد${RLM} علي${NBSP}`);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.value, 'محمد أحمد علي');
});

test('an English name pasted with hidden marks is an English name, stored clean', () => {
  const r = checkEnglishName(`Ahmed${LRM} Ali${ZWSP}${NBSP}Hassan`);
  assert.equal(r.ok, true, r.error);
  assert.equal(r.value, 'Ahmed Ali Hassan');
});

test('the certificate prints the name without the marks', () => {
  assert.equal(certificateName(`‫Ahmed Ali‬`), 'AHMED ALI');
  assert.equal(isEnglish(`${ZWSP}${RLM}`), false, 'marks alone are no name');
});

const recorder = () => {
  const calls = [];
  return { calls, query: async (sql, params) => { calls.push({ sql, params }); return [{ affectedRows: 1 }]; } };
};

test('the client\'s English name is saved clean, whichever screen sent it', async () => {
  const db = recorder();
  await setClientEnglishName(db, { tenantId: 't', subscriberId: 's1', nameEn: `${RLM}Mona${NBSP} Adel${ZWSP}` });
  assert.equal(db.calls[0].params[0], 'Mona Adel');
});

test('an Arabic or empty text is not saved as the client\'s English name', async () => {
  const db = recorder();
  await assert.rejects(setClientEnglishName(db, { tenantId: 't', subscriberId: 's1', nameEn: 'منى عادل' }), error => error.statusCode === 400);
  assert.equal(await setClientEnglishName(db, { tenantId: 't', subscriberId: 's1', nameEn: `${ZWSP}` }), false);
  assert.equal(db.calls.length, 0, 'nothing written');
});
