'use strict';

// The community lists load with the analytics and activity screens. GET /api/admin/community/posts answers view_community only, and the role
// sweep of 21 Nov 2026 saw it refuse the Dokki manager (إحصائيات فريق الدقي) and the sales-collection manager (سجل النشاط) with a 403 and a console
// error on every open. The list is asked only of an account that holds the permission, as the other lists beside it are.

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('the posts list is read only with view_community, as the route asks', () => {
  const route = read('api/routes/community.js');
  assert.match(route, /router\.get\('\/api\/admin\/community\/posts'[^\n]*requirePermission\('view_community'\)/);
  const runtime = read('admin/context/site-data-hooks/useAdminDataRuntime.ts');
  assert.match(runtime, /permitted\('view_community'\) \? mysqlCatalog\.listCommunityPosts\(\)/);
  assert.doesNotMatch(runtime, /\[\s*mysqlCatalog\.listCommunityPosts\(\)/);
});
