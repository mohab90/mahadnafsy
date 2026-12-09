'use strict';
/**
 * 25 Nov 2026, the owner's SEO report. What was carried out in code, and what must stay out of it:
 *
 *  - a course's seo_title / seo_description / seo_keywords come back from the API (the column list lacked them, so the admin form
 *    opened empty and every page re-wrote its title), and a save without those keys leaves the stored values alone;
 *  - the six renamed courses' old addresses (and the six proposed renames) answer 301 to the current one, only when that course exists;
 *  - a track with a slug is at /bundle/<slug>, in its canonical, its sitemap entry and the app;
 *  - the policies are noindex and out of the sitemap, the page titles of the front page, the lists and the clinic are the report's,
 *    and none of the texts a search engine reads claims an accreditation, a head-count or a discount nobody confirmed.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const seo = require('../lib/seoPages');
const { COURSE_COLS } = require('../lib/mappers');

const ROOT = path.join(__dirname, '..', '..');
const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n');
const SITE = 'https://mahadnafsy.com';

test('the course column list carries the three SEO fields, and the save keeps them when the request has none', () => {
  for (const column of ['seo_title', 'seo_description', 'seo_keywords']) assert.match(COURSE_COLS, new RegExp(`\\b${column}\\b`));
  const route = read('api/routes/admin/catalog.js');
  assert.match(route, /seo_title=IF\(\?, VALUES\(seo_title\), seo_title\)/, 'an absent key keeps the stored title');
  assert.match(route, /seo_keywords=IF\(\?, VALUES\(seo_keywords\), seo_keywords\)/);
  assert.match(route, /if \(value === undefined\) return \{ value: null, keep: 0 \}/);
});

test('the old course addresses go to the current ones, and no address redirects to itself or to another redirect', () => {
  const map = seo.LEGACY_COURSE_SLUGS;
  assert.equal(Object.keys(map).length, 18);
  assert.equal(map.utism, 'autism-spectrum-disorder');
  assert.equal(map['life-coach'], 'professional-life-coaching');
  for (const [old, current] of Object.entries(map)) {
    assert.notEqual(old, current);
    assert.ok(!Object.hasOwn(map, current), `${old} -> ${current} is a chain`);
  }
  assert.equal(map['mdkhl-alm-alnfs-alayjabya'], 'introduction-to-positive-psychology');
  const route = read('api/routes/seo-pages.js');
  assert.match(route, /res\.redirect\(301, `\$\{siteUrl\(\)\}\/c\//);
  assert.match(route, /if \(current\) return res\.redirect/, 'only when the current course is published');
});

test('a track with a slug is at /bundle/<slug>; one without keeps its id', () => {
  const withSlug = seo.bundlePage({ id: 'b-1774349853262', slug: 'clinical-diagnosis-and-cbt-track', title: 'مسار' }, SITE);
  assert.equal(withSlug.url, `${SITE}/bundle/clinical-diagnosis-and-cbt-track`);
  assert.equal(withSlug.path, '/bundle/clinical-diagnosis-and-cbt-track');
  const without = seo.bundlePage({ id: 'b-1', title: 'مسار' }, SITE);
  assert.equal(without.url, `${SITE}/bundle/b-1`);
  // The title is the app's: a written seo_title as it is, else the name and «مسار».
  assert.equal(seo.bundlePage({ id: 'b', title: 'ا', seo_title: 'عنوان' }, SITE).title, 'عنوان | معهد الدراسات النفسية');
  assert.equal(seo.bundlePage({ id: 'b', title: 'ا' }, SITE).title, 'ا — مسار | معهد الدراسات النفسية');
  assert.match(read('client/pages/BundleDetails.tsx'), /path: bundle\?\.id \? `\/bundle\/\$\{bundle\.slug \|\| bundle\.id\}`/);
  assert.match(read('api/routes/seo-pages.js'), /loc: `\/bundle\/\$\{bundle\.slug \|\| bundle\.id\}`/);
});

test('the policies are open to the crawler, noindex, and out of the sitemap', () => {
  assert.deepEqual(seo.NOINDEX_PAGES, ['/policies']);
  assert.ok(seo.STATIC_PAGES.some(([loc]) => loc === '/policies'), 'still prerendered');
  assert.doesNotMatch(seo.robotsTxt(SITE), /policies/, 'robots.txt does not block it, or Google never sees the noindex');
  assert.match(read('client/pages/Policies.tsx'), /path: '\/policies'[^}]*noindex: true/);
  assert.match(read('tools/generate-seo.mjs'), /filter\(\(\[loc\]\) => !NOINDEX_PAGES\.includes\(loc\)\)/);
  // The served sitemap also leaves out a page while it is empty (gallery, FAQ — 9 Dec 2026).
  assert.match(read('api/routes/seo-pages.js'), /filter\(\(\[loc\]\) => !NOINDEX_PAGES\.includes\(loc\) && !empty\.includes\(loc\)\)/);
});

test('the front page, the lists and the clinic carry the report\'s titles and descriptions', () => {
  const pageTitle = (file) => read(file).match(/useSeo\(\{ title: '([^']+)'/)[1];
  assert.equal(pageTitle('client/pages/Home.tsx'), 'دبلومات الصحة النفسية والعلاج النفسي أونلاين | معهد الدراسات النفسية');
  assert.equal(pageTitle('client/pages/HomeClassic.tsx'), pageTitle('client/pages/Home.tsx'));
  assert.equal(pageTitle('client/pages/Courses.tsx'), 'كورسات ودبلومات علم النفس والتربية | معهد الدراسات النفسية');
  assert.equal(pageTitle('client/pages/Bundles.tsx'), 'مسارات وباقات دبلومات علم النفس | معهد الدراسات النفسية');
  assert.equal(pageTitle('client/pages/Consultations.tsx'), 'العيادة النفسية: جلسات واستشارات نفسية | معهد الدراسات النفسية');
  // The shell a crawler gets for the front page says the same as the app does once it runs.
  const shell = read('client/index.html');
  assert.ok(shell.includes(`<title>${pageTitle('client/pages/Home.tsx')}</title>`));
});

test('no text a search engine reads claims an accreditation, a head-count or a discount', () => {
  const claims = /معتمد|12,000|15 دولة|40%|رواد|الأفضل/;
  const sources = [
    ['client/index.html', read('client/index.html').slice(0, read('client/index.html').indexOf('</head>'))],
    ...['Home', 'HomeClassic', 'Courses', 'Bundles', 'Consultations'].map(name => [`client/pages/${name}.tsx`, read(`client/pages/${name}.tsx`).match(/useSeo\(\{[^\n]+/)[0]]),
    ['client/lib/useSeo.ts', read('client/lib/useSeo.ts').match(/DEFAULT_DESCRIPTION = '[^']+'/)[0]],
    ['client/lib/seoText.ts', read('client/lib/seoText.ts')],
    ['api/lib/seoPages.js', read('api/lib/seoPages.js').replace(/^\s*(\/\/|\*|\/\*).*$/gm, '')],
  ];
  for (const [file, text] of sources) assert.doesNotMatch(text, claims, `${file} claims something nobody confirmed`);
});
