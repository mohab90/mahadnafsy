'use strict';
// A stored picture as a share card: the whole picture inside 1200×630, which is what the page's og:image tags declare (9 Dec 2026 report, item 11:
// an 8:5 cover was cut top and bottom by WhatsApp and Facebook).
const sharp = require('sharp');

const shareCard = source => sharp(source, { failOn: 'none' })
  .resize({ width: 1200, height: 630, fit: 'contain', background: '#ffffff' }).flatten({ background: '#ffffff' }).jpeg({ quality: 82 }).toBuffer();

async function sendShareCard(res, source) {
  const card = await shareCard(source);
  res.set('Cache-Control', 'public, max-age=31536000, immutable');
  res.type('image/jpeg');
  res.end(card);
}

module.exports = { shareCard, sendShareCard };
