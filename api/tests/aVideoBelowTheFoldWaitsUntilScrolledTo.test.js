'use strict';

// A course page with a lecture preview sat 3,400 px down the phone screen and still downloaded YouTube's player (3.5 MB of scripts and styles)
// on open: the site sweep of 21 Nov 2026 measured 5.7 MB for /c/c-0 against 2.8 MB for the next course. The frame is lazy, so a video
// off screen costs nothing until the visitor nears it; one in view loads at once.

const test = require('node:test');
const assert = require('node:assert/strict');
const { read } = require('./support/repo');

test('the video surface frame loads lazily', () => {
  const source = read('client/components/VideoSurface.tsx');
  const frame = /<iframe[\s\S]*?\/>/.exec(source);
  assert.ok(frame, 'the surface draws one frame');
  assert.match(frame[0], /loading="lazy"/);
});

test('the frame is mounted only when the surface is within a screen of the viewport', () => {
  const source = read('client/components/VideoSurface.tsx');
  assert.match(source, /new IntersectionObserver/);
  assert.match(source, /\{near && <iframe/);
});
