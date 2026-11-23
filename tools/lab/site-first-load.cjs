#!/usr/bin/env node
'use strict';
/**
 * The public site's first load on a phone: 375 px wide, "Slow 4G" (1.6 Mbit/s down, 150 ms round trip) and a 4x slower CPU, through the Chrome DevTools protocol.
 * Cold cache each time; every page is loaded --runs times (default 3) and the median of each number is printed.
 *
 *   node tools/lab/site-first-load.cjs --origin http://localhost:4095 [--paths /,/courses] [--runs 3] [--profile slow4g|fast4g]
 *
 * Lab only (a local origin: serve a production build of client/ with `vite preview`, API proxied to the lab). Needs e2e/node_modules (Playwright) or PLAYWRIGHT_DIR.
 */
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(__dirname, '..', '..', 'e2e', 'node_modules', 'playwright'));
const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : fallback; };
const ORIGIN = arg('origin', 'http://localhost:4095');
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(ORIGIN)) { console.error('Local origins only.'); process.exit(2); }
const PATHS = arg('paths', '/,/courses').split(',');
const RUNS = Number(arg('runs', 3));
const PROFILE = { slow4g: { latency: 150, downloadThroughput: 1.6 * 1024 * 1024 / 8, uploadThroughput: 750 * 1024 / 8 }, fast4g: { latency: 40, downloadThroughput: 9 * 1024 * 1024 / 8, uploadThroughput: 9 * 1024 * 1024 / 8 } }[arg('profile', 'slow4g')];
const median = xs => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };

(async () => {
  const browser = await chromium.launch({ args: ['--explicitly-allowed-ports=' + new URL(ORIGIN).port] });
  for (const pagePath of PATHS) {
    const runs = [];
    for (let i = 0; i < RUNS; i++) {
      const ctx = await browser.newContext({ viewport: { width: 375, height: 812 }, locale: 'ar-EG', isMobile: true, hasTouch: true, deviceScaleFactor: 2, serviceWorkers: 'block' });
      const page = await ctx.newPage();
      const cdp = await ctx.newCDPSession(page);
      await cdp.send('Network.enable');
      await cdp.send('Network.emulateNetworkConditions', { offline: false, ...PROFILE });
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
      await page.addInitScript(() => {
        window.__m = { lcp: 0 };
        new PerformanceObserver(list => { for (const e of list.getEntries()) window.__m.lcp = e.startTime; }).observe({ type: 'largest-contentful-paint', buffered: true });
      });
      let bytes = 0; let requests = 0; let images = 0; let js = 0;
      cdp.on('Network.loadingFinished', e => { bytes += e.encodedDataLength; requests++; });
      cdp.on('Network.responseReceived', e => { if (e.type === 'Image') images++; if (e.type === 'Script') js++; });
      const t0 = Date.now();
      await page.goto(`${ORIGIN}${pagePath}`, { waitUntil: 'load', timeout: 120000 });
      const loadMs = Date.now() - t0;
      await page.waitForTimeout(2500);
      const m = await page.evaluate(() => ({ fcp: (performance.getEntriesByName('first-contentful-paint')[0] || {}).startTime || 0, lcp: window.__m.lcp, ttfb: performance.getEntriesByType('navigation')[0].responseStart }));
      runs.push({ fcp: m.fcp, lcp: m.lcp, ttfb: m.ttfb, loadMs, kb: bytes / 1024, requests, images, js });
      await ctx.close();
    }
    const med = k => Math.round(median(runs.map(r => r[k])));
    console.log(`${pagePath.padEnd(14)} FCP ${med('fcp')} ms | LCP ${med('lcp')} ms | load ${med('loadMs')} ms | ${med('kb')} KB in ${med('requests')} requests (${med('js')} scripts, ${med('images')} images) [median of ${RUNS}, ${arg('profile', 'slow4g')}, CPU x4]`);
  }
  await browser.close();
})().catch(e => { console.error('SITE FIRST LOAD FAILED', e); process.exit(2); });
