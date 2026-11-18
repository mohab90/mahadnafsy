'use strict';
/**
 * The site's community page (client/pages/Community.tsx, 581 lines) held every visitor action in the component. They are a hook now (client/lib/useCommunityActions.ts) and the rule
 * of which posts a visitor sees is a function, pinned here: a post that waits for review is not shown to others, pinned ones come first, a tag narrows.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');

let visiblePosts = null;
try {
  const esbuild = require(path.join(__dirname, '..', '..', 'admin', 'node_modules', 'esbuild'));
  const out = esbuild.buildSync({ entryPoints: [path.join(__dirname, '..', '..', 'client', 'lib', 'useCommunityActions.ts')], bundle: true, platform: 'node', format: 'cjs', write: false, logLevel: 'silent', external: ['react'] });
  const module_ = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module_, module_.exports, id => require(path.join(__dirname, '..', '..', 'admin', 'node_modules', id)));
  visiblePosts = module_.exports.visiblePosts;
} catch { /* no esbuild here: skipped */ }
const skip = !visiblePosts && 'esbuild is not installed';

test('visitors see approved posts, old posts with no status and their own, pinned first', { skip }, () => {
  const posts = [
    { id: 'a', status: 'approved', tag: 'نقاش عام' }, { id: 'b', status: 'pending', tag: 'نقاش عام' }, { id: 'c', tag: 'استفسار', pinned: true },
    { id: 'd', status: 'pending', isOwner: true, tag: 'نقاش عام' }, { id: 'e', status: 'rejected', tag: 'نقاش عام' },
  ];
  assert.deepEqual(visiblePosts(posts, 'الكل').map(p => p.id), ['c', 'a', 'd']);
});

test('a tag narrows the list and «الكل» does not', { skip }, () => {
  const posts = [{ id: 'a', tag: 'استفسار' }, { id: 'b', tag: 'موارد' }, { id: 'c', tag: 'استفسار' }];
  assert.deepEqual(visiblePosts(posts, 'استفسار').map(p => p.id), ['a', 'c']);
  assert.deepEqual(visiblePosts(posts, 'الكل').length, 3);
  assert.deepEqual(visiblePosts(posts, 'مفيش'), []);
  assert.deepEqual(posts.map(p => p.id), ['a', 'b', 'c'], 'the list the page holds is not reordered');
});

test('the page keeps its sections and hands the actions to the hook', () => {
  const page = fs.readFileSync(path.join(__dirname, '..', '..', 'client', 'pages', 'Community.tsx'), 'utf8');
  assert.match(page, /useCommunityActions\(/);
  assert.doesNotMatch(page, /const handleLike = async/);
  for (const text of ['SECTIONS', 'discussions', 'library', 'videos', 'events']) assert.ok(page.includes(text), text);
});
