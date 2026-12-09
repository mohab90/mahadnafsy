'use strict';
// 9 Dec 2026 report, items 28 and 29.
const test = require('node:test');
const assert = require('node:assert/strict');
const { patch } = require('../../deploy/nginx/patch-canonical-nginx.cjs');

const conf = 'server {\n    server_name mahadnafsy.com www.mahadnafsy.com;\n    location = /sitemap.xml {\n    }\n}\n';

test('the rules go into the site block once', () => {
  const out = patch(conf);
  assert.ok(out.indexOf('www.mahadnafsy.com) {') < out.indexOf('location = /sitemap.xml'));
  assert.throws(() => patch(out), /already patched/);
  assert.throws(() => patch('server {}'), /nothing was changed/);
});

test('only a page address ending in a slash is redirected, keeping its query', () => {
  const pattern = new RegExp(/\$request_uri ~ "([^"]+)"/.exec(patch(conf))[1]);
  const to = uri => { const m = pattern.exec(uri); return m ? `/${m[1]}${m[2] || ''}` : null; };
  assert.equal(to('/courses/'), '/courses');
  assert.equal(to('/c/cbt/?a=1'), '/c/cbt?a=1');
  for (const uri of ['/', '/courses', '/api/courses/', '/uploads/x/', '/?next=/a/', '/courses?next=/a/']) assert.equal(to(uri), null, uri);
});
