'use strict';
// 25 Nov 2026 (comparison report, C3): the e-mail to the institute about a refund request put the customer's name, address and reason into HTML as typed,
// and the overdue-follow-up and overdue-instalment digests did the same with lead and client names. Whatever a customer or a lead typed is escaped before it
// reaches a staff mailbox.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const source = fs.readFileSync(path.join(__dirname, '..', 'routes', 'admin-utils.js'), 'utf8');

// The refund-request e-mail is gone (14 Dec 2026): the request is a notice on the management bell, shown as text (tests/aRefundRequestIsADashboardNotice.test.js).

// The overdue-follow-up and overdue-instalment digests that stood in admin-utils.js never ran (behind a switch fixed at false) and were removed on 15 Dec 2026;
// the follow-up reminder email was stopped by the owner on 14 Dec. Nothing in the file mails a staff member a customer's words any more.
test('the route file mails no digest of lead or client names', () => {
  assert.doesNotMatch(source, /sendEmail\(/);
  assert.doesNotMatch(source, /ROUTE_LOCAL_CRONS_ENABLED/);
});
