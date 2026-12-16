'use strict';
// 14 Dec 2026: Brevo refused mail whose From was the SMTP login. Whatever a caller passes as `from`, the address that leaves is the one
// configured as the sender (email settings, or EMAIL_FROM); a display name the caller gave is kept.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');

function stub(relative, exportsValue) {
  const file = require.resolve(path.join(__dirname, '..', 'lib', relative));
  require.cache[file] = { id: file, filename: file, loaded: true, exports: exportsValue };
}

stub('tenantSettings', { getTenantSetting: async () => ({ smtpHost: 'smtp-relay.brevo.com', smtpPort: 587, smtpUser: 'a1b2c3@smtp-brevo.com', senderAddress: 'otp@mahadnafsy.com' }) });
stub('brandSettings', { getBrandSettings: async () => { throw new Error('no brand in this test'); } });

const nodemailer = require('nodemailer');
const captured = [];
nodemailer.createTransport = () => ({ sendMail: async (opts) => { captured.push(opts); return { accepted: [opts.to], rejected: [] }; } });
const { mailer } = require('../lib/email');

test('a caller that names the SMTP login as its sender still sends from the approved address', async () => {
  captured.length = 0;
  await mailer.sendMail({ from: 'a1b2c3@smtp-brevo.com', to: 'admin@example.test', subject: 's', html: '<p>x</p>' });
  assert.match(captured[0].from, /<otp@mahadnafsy\.com>$/);
});

test('a display name the caller gave is kept on the approved address', async () => {
  captured.length = 0;
  await mailer.sendMail({ from: '"معهد الدراسات النفسية" <a1b2c3@smtp-brevo.com>', to: 'admin@example.test', subject: 's', html: '<p>x</p>' });
  assert.equal(captured[0].from, '"معهد الدراسات النفسية" <otp@mahadnafsy.com>');
});

test('with no sender given, the configured one is used', async () => {
  captured.length = 0;
  await mailer.sendMail({ to: 'admin@example.test', subject: 's', html: '<p>x</p>' });
  assert.match(captured[0].from, /<otp@mahadnafsy\.com>$/);
});
