'use strict';
/**
 * The owner, 15 Dec 2026: «ولا حذف ولا ارشفه عند خدمه العملاء», and 16 Dec: «عاوز يكون في مسح نهائي بعد الارشفه صلاحيه للادمن فقط».
 * The customer service inbox offers no delete; the permanent delete sits in the customers' archive, for an admin only.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const root = path.join(__dirname, '..', '..');
const read = file => fs.readFileSync(path.join(root, file), 'utf8');

test('the customer service inbox has no delete button', () => {
  const inbox = read('admin/pages/dashboard/tabs/CustomerInboxTab.tsx');
  assert.doesNotMatch(inbox, /adminDelete\(/);
  assert.doesNotMatch(inbox, /deleteTicketApi/);
});

test('the conversations on the inbox are forwarded and archived, never deleted (16 Dec 2026)', () => {
  const section = read('admin/pages/dashboard/tabs/inbox/ConversationsSection.tsx');
  assert.doesNotMatch(section, /adminDelete\(|method: 'DELETE'/);
  assert.match(section, /\/unified\?/);
  assert.match(section, /\/threads\/\$\{encodeURIComponent\(row\.id\)\}\/\$\{path\}/);
  const inbox = read('admin/pages/dashboard/tabs/CustomerInboxTab.tsx');
  assert.match(inbox, /<ConversationsSection /);
  assert.match(inbox, /value="conversation"/);
  const routes = read('api/routes/team-inbox.js');
  assert.match(routes, /router\.get\('\/api\/admin\/team-inbox\/unified', \.\.\.guard,/);
  assert.match(routes, /router\.post\('\/api\/admin\/team-inbox\/threads\/:id\/department', \.\.\.guard,/);
  assert.doesNotMatch(routes, /DELETE FROM inbox_threads/);
});

test('the permanent delete is in the archive, shown to an admin who may delete', () => {
  const archive = read('admin/pages/dashboard/tabs/ArchivedClientsTab.tsx');
  assert.match(archive, /\/purge`/);
  assert.match(archive, /const canPurge = isAdmin && canDelete;/);
});

test('the purge route asks for an admin and the delete list', () => {
  const routes = read('api/routes/core/catalog.js');
  assert.match(routes, /router\.post\('\/api\/admin\/subscribers\/:id\/purge', requireAuth, requireAdminOrStaff, requireAdmin, requireDeleteRight,/);
});
