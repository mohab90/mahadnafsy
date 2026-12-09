#!/usr/bin/env node
'use strict';
// 7 Dec 2026, the owner: «ارقام الشركة … مصدر واحد». The site now reads each figure from one content key (shared/instituteFigures.ts: institute.graduates,
// institute.years, institute.countries, institute.programs, institute.experts). This brings the saved content to it, once:
//   - each institute.* key is set from the figure the owner had typed in the old keys (the largest of them), so the editor shows it;
//   - a figure written inside a text the owner saved («أكثر من 35,000 متخصص», «منذ عام 2010») becomes its word in braces ({الخريجين}, {سنة_التأسيس}), so changing the
//     figure once changes the text too.
// Run on the server from /var/www/mahad-api:
//   node tools/institute-figures-one-source.cjs            dry run: what would change, writes nothing
//   node tools/institute-figures-one-source.cjs --apply    saves the old content to a JSON file first, then writes
//   ... --set=institute.graduates=25000 --set=institute.years=12    a figure the owner gave (7 Dec 2026: 12 years, 25,000+ graduates, 20+ lecturers)
require('dotenv').config();
const fs = require('node:fs');
const path = require('node:path');
const { pool } = require('../lib/db');

const APPLY = process.argv.includes('--apply');
// --set institute.graduates=25000 (repeatable): a figure the owner gave, written over what the old keys said. Only the five institute.* figures.
const FIGURE_KEYS = ['institute.graduates', 'institute.years', 'institute.countries', 'institute.programs', 'institute.experts'];
const SET = process.argv.filter(arg => arg.startsWith('--set=')).map(arg => arg.slice(6).split('='))
  .filter(([key, value]) => FIGURE_KEYS.includes(key) && /^\d+$/.test(value || ''));
const OLD = {
  'institute.graduates': ['home.stats.graduates', 'home.hero.trustCount', 'about.stats.graduates', 'joinus.stats.students'],
  'institute.years': ['about.stats.years'],
  'institute.countries': ['about.stats.countries', 'joinus.stats.countries'],
  'institute.programs': ['home.stats.programs', 'about.stats.programs', 'joinus.stats.programs'],
  'institute.experts': ['home.stats.experts'],
};
const TEXTS = ['about.heroSubtitle', 'about.storyParagraph1', 'about.storyParagraph2', 'home.heroSubtitle', 'home.feature4.desc', 'joinus.heroSubtitle', 'courses.subtitle'];

function figureNumber(value) {
  const text = String(value ?? '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[,،\s+]/g, '');
  const match = /^(\d+(?:\.\d+)?)(k|K|ألف|الف)?$/.exec(text);
  return match ? Math.round(Number(match[1]) * (match[2] ? 1000 : 1)) : Number.NaN;
}

function plan(content) {
  const next = { ...content };
  const changes = [];
  for (const [key, olds] of Object.entries(OLD)) {
    if (Number(figureNumber(content[key])) > 0) continue;
    const values = olds.map(old => figureNumber(content[old])).filter(value => value > 0);
    if (!values.length) continue;
    next[key] = String(Math.max(...values));
    changes.push(`${key}: (فاضي) → ${next[key]}`);
  }
  // The figure the texts were written with, before any --set.
  const graduates = figureNumber(next['institute.graduates']);
  const years = figureNumber(next['institute.years']);
  for (const [key, value] of SET) {
    if (String(next[key] ?? '') === value) continue;
    changes.push(`${key}: ${next[key] ?? '(فاضي)'} → ${value}`);
    next[key] = value;
  }
  for (const key of TEXTS) {
    const before = String(content[key] || '');
    if (!before) continue;
    let after = before;
    // Every number the texts were ever written with: the figure of today and the ones the old keys still say (9 Dec 2026: «35 ألف» stayed in two texts).
    for (const figure of new Set([graduates, ...OLD['institute.graduates'].map(old => figureNumber(content[old]))].filter(value => value >= 1000))) {
      const thousands = figure / 1000;
      const spellings = [figure.toLocaleString('en-US'), String(figure), `${thousands} ألف`, `${thousands}ألف`, `${thousands} الف`, `${thousands}الف`, `${thousands}K`];
      for (const spelling of spellings) after = after.replace(new RegExp(`(?<![0-9,])[+]?${spelling}[+]?(?![0-9])`, 'g'), '{الخريجين}');
    }
    after = after.replace(/(منذ|في)\s+(عام\s+)?(19|20)\d\d/g, (_whole, word, year) => `${word} ${year || ''}{سنة_التأسيس}`);
    if (years > 0) after = after.replace(new RegExp(`\\b${years}\\s+(عام|سنة|سنين|سنوات)`, 'g'), (_w, unit) => `{السنين} ${unit}`);
    if (after !== before) { next[key] = after; changes.push(`${key}:\n   قبل: ${before}\n   بعد: ${after}`); }
  }
  return { next, changes };
}

(async () => {
  const [rows] = await pool.query("SELECT tenant_id, config_json FROM tenant_settings WHERE section='content'");
  const planned = [];
  for (const row of rows) {
    const content = typeof row.config_json === 'string' ? JSON.parse(row.config_json) : (row.config_json || {});
    const { next, changes } = plan(content);
    console.log(`== ${row.tenant_id}: ${changes.length} تغيير`);
    for (const change of changes) console.log(` - ${change}`);
    if (changes.length) planned.push({ tenantId: row.tenant_id, content, next });
  }
  if (APPLY && planned.length) {
    // The content as it was, kept before anything is written.
    const file = path.join(process.cwd(), `content-before-figures-${Date.now()}.json`);
    fs.writeFileSync(file, JSON.stringify(planned.map(item => ({ tenant_id: item.tenantId, config_json: item.content })), null, 2));
    console.log(`اتحفظ اللي كان قبل كده في ${file}`);
    for (const item of planned) await pool.query("UPDATE tenant_settings SET config_json=? WHERE tenant_id=? AND section='content'", [JSON.stringify(item.next), item.tenantId]);
    console.log('اتكتب. الموقع بيقرا المحتوى الجديد بعد ما الكاش بتاعه يخلص (دقايق) أو بعد إعادة تشغيل الـ API.');
  }
  if (!APPLY) console.log('عرض بس: مفيش حاجة اتغيرت. شغّله بـ --apply عشان يتكتب.');
  await pool.end();
})().catch(error => { console.error(error.message); process.exit(1); });
