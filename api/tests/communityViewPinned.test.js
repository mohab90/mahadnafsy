'use strict';
/**
 * The community page (client/pages/Community.tsx): its «أكثر النقاشات» list was built from every post the page held, so a post waiting for approval or rejected could
 * be listed by title beside the approved ones. It now uses the same visibility rule as the discussions tab (client/lib/communityView.ts topPosts).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { bundle } = require('./support/repo');

const m = bundle('client/lib/communityView.ts');
const skip = !m && 'admin dependencies are not installed here';
const post = (id, likes, over = {}) => ({ id, likes, title: id, ...over });

test('the most-discussed list holds only what a visitor may see, most liked first, at most four', { skip }, () => {
  const posts = [post('a', 5), post('b', 50, { status: 'pending' }), post('c', 9, { status: 'approved' }), post('d', 40, { status: 'rejected' }), post('e', 1), post('f', 7), post('g', 6)];
  assert.deepEqual(m.topPosts(posts).map(p => p.id), ['c', 'f', 'g', 'a'], 'a pending or rejected post is not listed however liked');
  assert.deepEqual(m.topPosts(posts, 2).map(p => p.id), ['c', 'f']);
  assert.deepEqual(m.topPosts([post('o', 3, { status: 'pending', isOwner: true })]).map(p => p.id), ['o'], 'a visitor’s own waiting post is theirs to see');
  assert.deepEqual(m.topPosts([]), []);
  assert.deepEqual(posts.map(p => p.id), ['a', 'b', 'c', 'd', 'e', 'f', 'g'], 'the input is not reordered');
});

test('a tag has its colour, a tag the page does not know gets the neutral one, and an inherited property is not a colour', { skip }, () => {
  assert.match(m.getTagColor('نقاش حالة'), /primary-50/);
  const neutral = 'bg-paper text-muted-strong border-line';
  for (const tag of ['tag جديد', '', 'constructor', '__proto__', 'toString']) assert.equal(m.getTagColor(tag), neutral, tag);
  assert.equal(m.upcomingCount([{ d: 1 }, { d: 0 }, { d: 1 }], e => e.d === 1), 2);
  assert.equal(m.upcomingCount([], () => true), 0);
});
