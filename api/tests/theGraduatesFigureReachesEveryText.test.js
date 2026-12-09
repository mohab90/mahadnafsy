'use strict';
// 9 Dec 2026, the owner: 25,000 graduates. «35 ألف» was still on the site in two saved texts the tool did not read.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const read = file => fs.readFileSync(path.join(__dirname, '..', '..', file), 'utf8');

test('the tool turns every spelling of an old graduates number into the word in braces', () => {
  const source = read('api/tools/institute-figures-one-source.cjs');
  const body = source.slice(source.indexOf('const OLD'), source.indexOf('(async () =>'));
  const plan = new Function('SET', `${body}; return plan;`)([]);
  const { next } = plan({
    'institute.graduates': '25000', 'home.stats.graduates': '35K',
    'home.feature4.desc': 'انضم لأكثر من 35ألف متخصص', 'about.storyParagraph2': 'تخريج أكثر من 35 ألف متدرب', 'home.heroSubtitle': '+35,000 خريج و135,000 زيارة',
  });
  assert.equal(next['home.feature4.desc'], 'انضم لأكثر من {الخريجين} متخصص');
  assert.equal(next['about.storyParagraph2'], 'تخريج أكثر من {الخريجين} متدرب');
  assert.equal(next['home.heroSubtitle'], '{الخريجين} خريج و135,000 زيارة');
});

test('the home page fills the figures in the community card', () => {
  for (const file of ['client/components/home/WhyChooseSection.tsx', 'client/pages/HomeClassic.tsx']) {
    assert.match(read(file), /desc: fillFigures\(content\['home\.feature4\.desc'\]/, file);
  }
});
