'use strict';
// 9 Dec 2026 report, item 11: pages declared a 1200×630 share picture and served an 8:5 cover.
const test = require('node:test');
const assert = require('node:assert/strict');
const sharp = require('sharp');
const seo = require('../lib/seoPages');
const { shareCard } = require('../lib/shareCard');

const shell = '<head><title>x</title><meta property="og:image" content="a" /><meta property="og:image:width" content="1200" />\n<meta property="og:image:height" content="630" /><meta name="twitter:image" content="a" /></head><div id="root"></div>';

test('a stored picture is shared as a 1200×630 card', async () => {
  const source = await sharp({ create: { width: 960, height: 600, channels: 3, background: '#900' } }).webp().toBuffer();
  const meta = await sharp(await shareCard(source)).metadata();
  assert.deepEqual([meta.width, meta.height, meta.format], [1200, 630, 'jpeg']);
  const html = seo.render(shell, { url: 'u', title: 't', description: 'd', image: 'https://x.test/api/media/tenant-default/99a5b9d16ed223c0bb9496d3.webp' });
  assert.match(html, /og:image" content="[^"]+\.webp\?share=1"/);
  assert.match(html, /og:image:width" content="1200"/);
});

test('a picture hosted elsewhere declares no size it may not have', () => {
  const html = seo.render(shell, { url: 'u', title: 't', description: 'd', image: 'https://other.test/p.jpg' });
  assert.doesNotMatch(html, /og:image:(width|height)/);
});
