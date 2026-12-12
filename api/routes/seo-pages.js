'use strict';
/**
 * Course and bundle pages, and the sitemap, served fresh between releases.
 *
 * «صفحات الكورسات في جوجل» (11 Oct 2026). tools/generate-seo.mjs writes them
 * into the client build at release time and nowhere else, so a course published
 * after a release had no page of its own and no place in the sitemap, and an
 * edited course kept its old title in Google and its old card on WhatsApp,
 * until the next release.
 *
 * Served rather than written: the build nginx serves lives in a release
 * directory that belongs to root and is replaced by every release, so a file
 * the API wrote there would be refused or thrown away. nginx sends /c/…,
 * /course/…, /bundle/… and /sitemap.xml here first and falls back to the
 * release's own files when this answers anything but 200 (deploy/nginx/
 * mahad-web.conf.example), so the site is never worse off than before.
 *
 * Fresh means: the catalogue is cached for ten minutes, and a course or bundle
 * saved in the admin drops the cache at once (cacheInvalidate('courses',
 * 'bundles') in routes/admin/catalog.js matches these keys).
 */
const express = require('express');
const fs = require('node:fs');
const router = express.Router();
const logger = require('../lib/logger').child({ module: 'seo-pages-route' });
const { pool, cached } = require('../lib/db');
const { publicLimiter } = require('../middleware/rateLimits');
const { loadPublicPrices } = require('../lib/publicPrices');
const { STATIC_PAGES, NOINDEX_PAGES, LEGACY_COURSE_SLUGS, LEGACY_BUNDLE_SLUGS, render, coursePage, bundlePage, sitemapXml } = require('../lib/seoPages');
const { publicSiteUrl } = require('../lib/siteUrl');

const CATALOG_TTL_MS = 10 * 60 * 1000;
const SHELL_URL_TTL_MS = 60 * 1000;

const siteUrl = () => publicSiteUrl('SEO_SITE_URL');

// The live build's index.html. Read from disk where nginx serves it, so the page
// always names the current release's asset files — stat'ed on every request,
// since a release swaps the directory behind the path. Elsewhere (the container
// deployment) it is fetched from the site itself and kept a minute.
const shellFiles = () => [process.env.SEO_SHELL_FILE, '/opt/mahad/static/client/index.html'].filter(Boolean);
const looksLikeShell = html => /<div id="root">/.test(html) && /<link rel="canonical"/.test(html);
let fileShell = { key: '', html: '' };
let urlShell = { at: 0, html: '' };

async function loadShell() {
  for (const file of shellFiles()) {
    try {
      const stat = fs.statSync(file);
      const key = `${file}:${stat.ino}:${stat.mtimeMs}:${stat.size}`;
      if (fileShell.key !== key) fileShell = { key, html: fs.readFileSync(file, 'utf8') };
      if (looksLikeShell(fileShell.html)) return fileShell.html;
    } catch { /* not on this host */ }
  }
  if (urlShell.html && Date.now() - urlShell.at < SHELL_URL_TTL_MS) return urlShell.html;
  const url = process.env.SEO_SHELL_URL || `${siteUrl()}/index.html`;
  const response = await fetch(url, { headers: { Accept: 'text/html' }, signal: AbortSignal.timeout(4000) });
  const html = response.ok ? await response.text() : '';
  if (!looksLikeShell(html)) throw new Error(`no app shell at ${url} (HTTP ${response.status})`);
  urlShell = { at: Date.now(), html };
  return html;
}

const courses = tenantId => cached(`courses-seo:${tenantId}`, CATALOG_TTL_MS, async () => {
  const [rows] = await pool.query(
    `SELECT id, slug, course_code, title, seo_title, seo_description, seo_keywords, short_description, LEFT(description, 2000) AS description,
            instructor, level, hours, duration, thumbnail, updated_at, created_at, modules_json, course_modules_json, details_content_json
       FROM courses
      WHERE tenant_id=? AND is_published=1 AND deleted_at IS NULL
      ORDER BY sort_order ASC, created_at DESC LIMIT 1000`, [tenantId]);
  return rows;
});

const bundles = tenantId => cached(`bundles-seo:${tenantId}`, CATALOG_TTL_MS, async () => {
  const [rows] = await pool.query(
    `SELECT b.id, b.slug, b.title, b.seo_title, b.seo_description, b.short_description, LEFT(b.description, 2000) AS description,
            b.thumbnail, b.updated_at, b.created_at,
            (SELECT c.thumbnail FROM bundle_courses bc
               JOIN courses c ON c.id=bc.course_id AND c.tenant_id=bc.tenant_id
              WHERE bc.bundle_id=b.id AND bc.tenant_id=b.tenant_id
              ORDER BY bc.sort_order LIMIT 1) AS first_course_thumbnail
       FROM bundles b
      WHERE b.tenant_id=? AND b.is_published=1 AND b.deleted_at IS NULL
      ORDER BY b.sort_order ASC, b.created_at DESC LIMIT 500`, [tenantId]);
  return rows;
});

// A track's published courses in its own order, for the links on the track's page.
const bundleCourses = (tenantId, bundleId) => cached(`bundles-seo:${tenantId}:courses:${bundleId}`, CATALOG_TTL_MS, async () => {
  const [rows] = await pool.query(
    `SELECT c.id, c.slug, c.title
       FROM bundle_courses bc
       JOIN courses c ON c.id=bc.course_id AND c.tenant_id=bc.tenant_id
      WHERE bc.bundle_id=? AND bc.tenant_id=? AND c.is_published=1 AND c.deleted_at IS NULL
      ORDER BY bc.sort_order ASC LIMIT 50`, [bundleId, tenantId]);
  return rows;
});

// The instructors the site shows (the same rows /api/therapists lists), for the sitemap.
const instructors = tenantId => cached(`therapists:${tenantId}:seo`, CATALOG_TTL_MS, async () => {
  const [rows] = await pool.query(
    'SELECT id, name, title, specialty, bio, image, seo_title, seo_description, created_at FROM therapists WHERE is_active=1 AND tenant_id=? ORDER BY sort_order ASC LIMIT 200', [tenantId]);
  return rows;
});

// Under the community routes' own prefix, so saving an event drops it too.
const events = tenantId => cached(`community:${tenantId}:events-seo`, CATALOG_TTL_MS, async () => {
  const [rows] = await pool.query(
    'SELECT id, slug FROM community_events WHERE tenant_id=? ORDER BY event_date DESC, created_at DESC LIMIT 200', [tenantId]);
  return rows;
});

// A page with nothing on it is not offered to a search: the gallery with no picture and the FAQ with no published question were in the
// sitemap empty (9 Dec 2026 report, integration items 13–14). They come back by themselves once the panel fills them.
const emptyPages = tenantId => cached(`seo:${tenantId}:empty-pages`, CATALOG_TTL_MS, async () => {
  const { getTenantSetting } = require('../lib/tenantSettings');
  const content = await getTenantSetting('content', { tenantId, fallback: {} }) || {};
  let pictures = [];
  try { pictures = JSON.parse(content['institute.gallery.images'] || '[]'); } catch { pictures = []; }
  const [[faq]] = await pool.query('SELECT COUNT(*) AS n FROM faq_entries WHERE tenant_id=? AND is_published=1', [tenantId]);
  return [
    ...(Array.isArray(pictures) && pictures.length ? [] : ['/institute-gallery']),
    ...(Number(faq?.n) ? [] : ['/faq']),
  ];
});

/** Everything the sitemap lists, in the order the release's generator lists it. */
async function sitemapUrls(tenantId) {
  const empty = await emptyPages(tenantId).catch(() => []);
  const urls = STATIC_PAGES.filter(([loc]) => !NOINDEX_PAGES.includes(loc) && !empty.includes(loc)).map(([loc, priority, changefreq]) => ({ loc, priority, changefreq }));
  for (const course of await courses(tenantId)) {
    const slug = course.slug || course.id;
    if (slug) urls.push({ loc: `/c/${slug}`, priority: '0.8', changefreq: 'weekly', lastmod: course.updated_at || course.created_at });
  }
  for (const bundle of await bundles(tenantId)) {
    urls.push({ loc: `/bundle/${bundle.slug || bundle.id}`, priority: '0.8', changefreq: 'weekly', lastmod: bundle.updated_at || bundle.created_at });
  }
  for (const instructor of await instructors(tenantId).catch(() => [])) {
    urls.push({ loc: `/instructor/${instructor.id}`, priority: '0.6', changefreq: 'monthly', lastmod: instructor.created_at });
  }
  for (const event of await events(tenantId).catch(() => [])) {
    const slug = event.slug || event.id;
    if (slug) urls.push({ loc: `/community/events/${slug}`, priority: '0.6', changefreq: 'weekly' });
  }
  return urls;
}

router.get('/api/seo/sitemap.xml', publicLimiter, async (req, res) => {
  try {
    const xml = sitemapXml(await sitemapUrls(req.tenantId), siteUrl());
    res.set('Cache-Control', 'public, max-age=600');
    res.type('application/xml').send(xml);
  } catch (e) {
    logger.error('[seo/sitemap]', e.message);
    res.status(503).type('text/plain').send('sitemap unavailable');
  }
});

// A link built from nothing. No course or track can hold one of these names, so it is answered before the catalogue or the page is read, with where the visitor was
// going: /c/null and /bundle/null came 45 times in three days (1 Dec 2026).
const NO_KEY = /^(null|undefined|nan|\[object object\])$/i;

/**
 * One product's page: /c/<slug> or /course/<id> (both canonical to /c/<slug>),
 * or /bundle/<id>. 404 for anything unpublished, which nginx answers with the
 * app itself — the app has its own «not found».
 */
router.get('/api/seo/page/:kind(c|course|bundle)/:key', publicLimiter, async (req, res) => {
  try {
    const key = String(req.params.key || '').slice(0, 200);
    if (NO_KEY.test(key)) return res.redirect(301, `${siteUrl()}/${req.params.kind === 'bundle' ? 'bundles' : 'courses'}`);
    let page = null;
    // The page still opens when the prices cannot be read; it only says none.
    const priceOf = async item => (await loadPublicPrices(req.tenantId).catch(() => null))?.items?.[item];
    if (req.params.kind === 'bundle') {
      const list = await bundles(req.tenantId);
      const bundle = list.find(row => row.slug && String(row.slug) === key) || list.find(row => String(row.id) === key);
      // One address per track: a track with a slug answers its id with a 301 to the slug, so the two are never two pages.
      if (bundle && bundle.slug && String(bundle.slug) !== key) return res.redirect(301, `${siteUrl()}/bundle/${encodeURIComponent(bundle.slug)}`);
      if (bundle) page = bundlePage({ ...bundle, prices: await priceOf(`bundle:${bundle.id}`) }, siteUrl(), bundle.first_course_thumbnail,
        await bundleCourses(req.tenantId, bundle.id).catch(() => []));
      else if (Object.hasOwn(LEGACY_BUNDLE_SLUGS, key)) {
        const current = list.find(row => String(row.slug || '') === LEGACY_BUNDLE_SLUGS[key]);
        if (current) return res.redirect(301, `${siteUrl()}/bundle/${encodeURIComponent(current.slug)}`);
      }
    } else {
      const list = await courses(req.tenantId);
      const course = list.find(row => String(row.slug || '') === key) || list.find(row => String(row.id) === key);
      if (course) page = coursePage({ ...course, slug: course.slug || course.id, prices: await priceOf(`course:${course.id}`) }, siteUrl());
      else if (Object.hasOwn(LEGACY_COURSE_SLUGS, key)) {
        // A renamed course's old address: 301 to the current one, never a 404 (and never before the rename has happened).
        const current = list.find(row => String(row.slug || '') === LEGACY_COURSE_SLUGS[key]);
        if (current) return res.redirect(301, `${siteUrl()}/c/${encodeURIComponent(current.slug)}`);
      }
    }
    if (!page) return res.status(404).type('text/plain').send('not found');
    const html = render(await loadShell(), page);
    // Like every HTML page of the site: it names the release's asset files.
    res.set('Cache-Control', 'no-store');
    // This is the app's own page, not an API answer: the API's headers
    // (lib/httpApp.js helmet — script-src 'none', img-src 'self') would stop
    // the app's scripts and the course images from loading on it. It gets the
    // site's headers from nginx instead (deploy/nginx/mahad-security-headers.conf).
    for (const header of ['Content-Security-Policy', 'Cross-Origin-Opener-Policy', 'Cross-Origin-Resource-Policy', 'X-Frame-Options']) {
      res.removeHeader(header);
    }
    res.type('html').send(html);
  } catch (e) {
    logger.warn('[seo/page]', e.message);
    res.status(503).type('text/plain').send('page unavailable');
  }
});

router._test = {
  loadShell, sitemapUrls,
  reset() { fileShell = { key: '', html: '' }; urlShell = { at: 0, html: '' }; },
};

module.exports = router;
