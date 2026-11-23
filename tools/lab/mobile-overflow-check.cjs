#!/usr/bin/env node
'use strict';
/**
 * Every screen of a role's own menu on a phone, in a real browser: horizontal overflow, tables wider than the screen with no inner scroll,
 * tap targets under 40 px, text under 12 px, clipped text, dialogs taller than the screen with no scroll (23 Nov 2026, mobile review).
 *
 *   node tools/lab/mobile-overflow-check.cjs --origin http://localhost:4084 --email admin@perf.test --label admin [--width 375 --height 812] [--out DIR] [--screens-from DIR] [--shots] [--modals]
 *
 * Lab only (the password is the lab's, Perf!Local1; local origins are the only ones accepted). Signs in, opens the phone menu (☰), clicks every entry, and measures each screen it
 * lands on. With --screens-from the screens come from that folder's screens.json (a phone run writes it) and are opened by address instead, so a desktop width can be compared
 * with a phone width on the very same screens. Writes <out>/<label>/result.json and prints one line per screen; exits 1 when any screen overflows sideways.
 * Needs e2e/node_modules (Playwright), the lab API and the admin dev server.
 */
const fs = require('fs');
const path = require('path');
const { chromium } = require(process.env.PLAYWRIGHT_DIR || path.join(__dirname, '..', '..', 'e2e', 'node_modules', 'playwright'));

const arg = (name, fallback) => { const i = process.argv.indexOf(`--${name}`); return i > -1 ? process.argv[i + 1] : fallback; };
const flag = name => process.argv.includes(`--${name}`);
const ORIGIN = arg('origin', 'http://localhost:4084');
const EMAIL = arg('email', 'admin@perf.test');
const LABEL = arg('label', 'admin');
const WIDTH = Number(arg('width', 375));
const HEIGHT = Number(arg('height', 812));
const OUT = path.join(arg('out', path.join(process.cwd(), 'mobile-check')), LABEL);
const SCREENS_FROM = arg('screens-from', '');
if (!/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/.test(ORIGIN)) { console.error('The check signs in with the lab password: local origins only.'); process.exit(2); }
fs.mkdirSync(OUT, { recursive: true });

// Runs inside the page. Returns plain numbers and short samples; no layout is changed.
function measure(viewportWidth) {
  const vw = viewportWidth;
  const visible = el => { const r = el.getBoundingClientRect(); if (r.width < 1 || r.height < 1) return false; const s = getComputedStyle(el); return s.visibility !== 'hidden' && s.display !== 'none' && s.opacity !== '0'; };
  const label = el => ((el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.getAttribute('placeholder') || el.tagName) + '').trim().replace(/\s+/g, ' ').slice(0, 40);
  const tag = el => `${el.tagName.toLowerCase()}.${(typeof el.className === 'string' ? el.className : '').split(/\s+/).filter(c => !/^(hover|focus|transition|font|shadow)/.test(c)).slice(0, 5).join('.')}`;
  const root = document.scrollingElement;
  const out = { scrollWidth: root.scrollWidth, innerWidth: vw, overflowX: root.scrollWidth > vw + 1, culprits: [], tables: [], tapSmall: [], tinyFont: [], clipped: [], fixedCovers: [] };
  const all = [...document.body.querySelectorAll('*')];
  // Elements poking out of the right/left edge, outermost only.
  const poking = all.filter(el => { if (!visible(el)) return false; const r = el.getBoundingClientRect(); return (r.right > vw + 1 || r.left < -1) && getComputedStyle(el).position !== 'fixed'; });
  // A real inner scroller (auto/scroll) keeps what is inside it reachable; an overflow:hidden box does not: whatever pokes out of it is cut off.
  const scrollParent = el => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { if (/(auto|scroll)/.test(getComputedStyle(p).overflowX)) return p; } return null; };
  const cutOff = el => { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) { const s = getComputedStyle(p); if (/(auto|scroll)/.test(s.overflowX)) return null; if (/(hidden|clip)/.test(s.overflowX)) { const pr = p.getBoundingClientRect(); const r = el.getBoundingClientRect(); if (r.right > pr.right + 2 || r.left < pr.left - 2) return p; } } return null; };
  out.culprits = poking.filter(el => !scrollParent(el) && getComputedStyle(el).pointerEvents !== 'none').filter(el => !poking.includes(el.parentElement) || !!scrollParent(el.parentElement)).slice(0, 5)
    .map(el => `${el.tagName.toLowerCase()}.${(el.className && el.className.baseVal === undefined ? String(el.className) : '').split(/\s+/).slice(0, 4).join('.')} ${Math.round(el.getBoundingClientRect().width)}px «${label(el)}»`);
  for (const t of document.querySelectorAll('table')) {
    if (!visible(t)) continue; const r = t.getBoundingClientRect();
    if (r.width > vw + 1 && !scrollParent(t)) out.tables.push(`table ${Math.round(r.width)}px, no inner scroll`);
    else if (r.width > vw + 1) out.tables.push(null);
  }
  out.tables = out.tables.filter(Boolean).slice(0, 5);
  out.cutOff = [];
  for (const el of document.querySelectorAll('button, a[href], input, select, textarea, h1, h2, h3, p, span, label, td, th')) {
    if (!visible(el)) continue;
    if (!/^(BUTTON|A|INPUT|SELECT|TEXTAREA)$/.test(el.tagName) && !([...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 1))) continue;
    if (/ellipsis/.test(getComputedStyle(el).textOverflow)) continue;
    if (el.tagName === 'TH' && el.closest('table.rt-stack')) continue; // the header a card-table keeps for screen readers only
    const box = cutOff(el); if (box) out.cutOff.push(`${el.tagName.toLowerCase()} «${label(el)}» pokes out of a hidden box`);
  }
  out.cutOff = [...new Set(out.cutOff)];
  out.counts = { cutOff: out.cutOff.length };
  out.cutOff = out.cutOff.slice(0, 6);
  const tapSel = 'button, a[href], select, input:not([type=hidden]):not([type=checkbox]):not([type=radio]), textarea, [role=button], [role=tab], summary';
  for (const el of document.querySelectorAll(tapSel)) {
    if (!visible(el)) continue; const r = el.getBoundingClientRect();
    if (el.tagName === 'A' && getComputedStyle(el).display === 'inline') continue; // a link inside a sentence
    if (r.right < 0 || r.left > vw) continue;
    if (r.height < 40 || r.width < 40) out.tapSmall.push(`${Math.round(r.width)}x${Math.round(r.height)} ${tag(el)} «${label(el)}»`);
  }
  for (const el of all) {
    if (!visible(el)) continue;
    const own = [...el.childNodes].some(n => n.nodeType === 3 && n.textContent.trim().length > 1);
    if (!own) continue;
    const s = getComputedStyle(el); const fs = parseFloat(s.fontSize);
    if (fs < 12) out.tinyFont.push(`${fs}px ${tag(el)} «${(el.textContent || '').trim().slice(0, 30)}»`);
    if (/(hidden|clip)/.test(s.overflowX) && s.textOverflow !== 'ellipsis' && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0 && s.whiteSpace !== 'normal' && !/(auto|scroll)/.test(s.overflowX)) out.clipped.push(`«${(el.textContent || '').trim().slice(0, 30)}» ${el.clientWidth}<${el.scrollWidth}`);
    if (/(hidden|clip)/.test(s.overflowX) && s.textOverflow !== 'ellipsis' && s.whiteSpace === 'normal' && el.scrollWidth > el.clientWidth + 2 && el.clientWidth > 0) out.clipped.push(`«${(el.textContent || '').trim().slice(0, 30)}» wide ${el.clientWidth}<${el.scrollWidth}`);
  }
  // Fixed things that sit over the page (not the dialogs: those are measured on their own).
  for (const el of all) {
    const s = getComputedStyle(el); if (s.position !== 'fixed' || !visible(el)) continue;
    const r = el.getBoundingClientRect(); if (r.width >= vw - 4 && r.height >= innerHeight - 4) continue;
    if (r.width * r.height < 400) continue;
    out.fixedCovers.push(`${Math.round(r.width)}x${Math.round(r.height)} at ${Math.round(r.left)},${Math.round(r.top)} «${label(el)}»`);
  }
  out.tapSmall = [...new Set(out.tapSmall)]; out.tinyFont = [...new Set(out.tinyFont)]; out.clipped = [...new Set(out.clipped)];
  out.counts = { ...out.counts, tapSmall: out.tapSmall.length, tinyFont: out.tinyFont.length, clipped: out.clipped.length };
  out.tapSmall = out.tapSmall.slice(0, 60); out.tinyFont = out.tinyFont.slice(0, 40); out.clipped = out.clipped.slice(0, 10); out.fixedCovers = out.fixedCovers.slice(0, 6);
  return out;
}

// Opens the first «add»-style button of the screen and measures the dialog it brings up: taller than the screen with nothing to scroll, or buttons out of reach.
async function measureModal(p) {
  const opened = await p.evaluate(() => {
    const cand = [...document.querySelectorAll('main button, #root button')].filter(b => { const r = b.getBoundingClientRect(); return r.width > 0 && r.top > 60 && r.top < innerHeight && /^(\+|إضافة|اضافة|جديد|تسجيل|إنشاء|انشاء)/.test((b.innerText || '').trim()); });
    if (!cand.length) return false; cand[0].click(); return (cand[0].innerText || '').trim().slice(0, 30);
  });
  if (!opened) return null;
  await p.waitForTimeout(700);
  const res = await p.evaluate(() => {
    const overlays = [...document.querySelectorAll('div.fixed')].filter(e => { const r = e.getBoundingClientRect(); return r.width >= innerWidth - 4 && r.height >= innerHeight * 0.6 && getComputedStyle(e).display !== 'none' && (e.innerText || '').trim().length > 5; });
    if (!overlays.length) return { found: false };
    const ov = overlays[overlays.length - 1];
    const panel = [...ov.querySelectorAll('div')].filter(d => { const r = d.getBoundingClientRect(); return r.width > 150 && r.height > 120 && /(rounded|bg-white)/.test(d.className); }).sort((a, b) => b.getBoundingClientRect().height - a.getBoundingClientRect().height)[0] || ov;
    const r = panel.getBoundingClientRect();
    const scrolls = [ov, ...ov.querySelectorAll('*')].some(e => { const s = getComputedStyle(e); return /(auto|scroll)/.test(s.overflowY) && e.scrollHeight > e.clientHeight + 4; });
    const btns = [...ov.querySelectorAll('button')].filter(b => b.getBoundingClientRect().width > 0 && /(حفظ|إضافة|اضافة|تأكيد|إرسال|تسجيل|إنشاء|انشاء|اعتماد)/.test(b.innerText || ''));
    // A button inside the dialog's own scrolling body is reached by scrolling it; only the ones outside it must already be on screen.
    const inScroll = b => { for (let q = b.parentElement; q && q !== ov; q = q.parentElement) if (/(auto|scroll)/.test(getComputedStyle(q).overflowY)) return true; return false; };
    const unreachable = btns.filter(b => !inScroll(b)).filter(b => { const br = b.getBoundingClientRect(); return br.bottom > innerHeight + 1 || br.top < 0; }).length;
    const clipTop = r.top < -1;
    return { found: true, panelHeight: Math.round(r.height), innerHeight, panelWidth: Math.round(r.width), tooTall: r.height > innerHeight + 1, scrolls, unreachable, clipTop, wide: r.right > innerWidth + 1 || r.left < -1 };
  });
  return { trigger: opened, ...res };
}

(async () => {
  const browser = await chromium.launch({ args: ['--explicitly-allowed-ports=' + new URL(ORIGIN).port] });
  const ctx = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, locale: 'ar-EG', hasTouch: WIDTH < 768, isMobile: WIDTH < 768, deviceScaleFactor: 1 });
  const p = await ctx.newPage();
  const isApi = u => { try { return new URL(u).pathname.startsWith('/api/'); } catch { return false; } }; // not the dev server's /lib/api/*.ts modules
  const pendingCalls = { n: 0 };
  // Speed: every /api/ call of the screen being loaded (time, size, status) and its console errors.
  const track = { calls: new Map(), errors: 0, failed: 0 };
  const resetTrack = () => { track.calls = new Map(); track.errors = 0; track.failed = 0; };
  p.on('request', r => { if (isApi(r.url())) { pendingCalls.n++; track.calls.set(r, { url: r.url().replace(ORIGIN, '').split('?')[0], t0: Date.now(), ms: null, bytes: 0, status: 0 }); } });
  p.on('requestfinished', async r => {
    if (!isApi(r.url())) return;
    pendingCalls.n = Math.max(0, pendingCalls.n - 1);
    const c = track.calls.get(r); if (!c) return;
    c.ms = Date.now() - c.t0;
    try { const res = await r.response(); c.status = res ? res.status() : 0; const sizes = await r.sizes(); c.bytes = sizes.responseBodySize + sizes.responseHeadersSize; } catch { /* a redirect or an aborted call */ }
    if (c.status >= 400) track.failed++;
  });
  p.on('requestfailed', r => { if (isApi(r.url())) { pendingCalls.n = Math.max(0, pendingCalls.n - 1); track.failed++; const c = track.calls.get(r); if (c) c.ms = Date.now() - c.t0; } });
  p.on('console', m => { if (m.type() === 'error') track.errors++; });
  p.on('pageerror', () => { track.errors++; });
  const summarizeTrack = settleMs => {
    const list = [...track.calls.values()];
    const slow = list.reduce((a, c) => (c.ms || 0) > (a.ms || 0) ? c : a, { ms: 0, url: '' });
    return { settleMs, calls: list.length, kb: Math.round(list.reduce((a, c) => a + c.bytes, 0) / 1024), slowestMs: slow.ms || 0, slowest: slow.url, errors: track.errors, failed: track.failed };
  };
  const median = xs => { const s = [...xs].sort((a, b) => a - b); return s[Math.floor(s.length / 2)]; };
  const settle = async () => {
    const t0 = Date.now(); let quiet = null;
    while (Date.now() - t0 < 25000) {
      const spinning = await p.evaluate(() => !!document.querySelector('.animate-spin') || document.body.innerText.trim().length < 40).catch(() => true);
      if (pendingCalls.n === 0 && !spinning) { quiet = quiet || Date.now(); if (Date.now() - quiet > 700) return; } else quiet = null;
      await p.waitForTimeout(100);
    }
  };
  const slug = s => String(s).replace(/[^\w؀-ۿ-]+/g, '_').slice(0, 40);
  const result = { label: LABEL, email: EMAIL, width: WIDTH, height: HEIGHT, landing: null, menu: null, screens: [] };

  await p.goto(`${ORIGIN}/login`); await settle();
  await p.locator('input[type=email]').first().fill(EMAIL);
  await p.locator('input[type=password]').first().fill('Perf!Local1');
  await p.keyboard.press('Enter');
  await p.waitForURL(/dashboard/, { timeout: 30000 });
  await p.waitForTimeout(3500); await settle();
  result.landing = p.url().replace(ORIGIN, '');

  const record = async (name, url, speed) => {
    const m = await p.evaluate(measure, WIDTH);
    const row = { name, url, ...m, speed: speed || null };
    if (flag('shots')) await p.screenshot({ path: path.join(OUT, `${slug(name)}.png`) }).catch(() => {});
    if (flag('modals')) {
      row.modal = await measureModal(p).catch(() => null);
      if (row.modal && flag('shots')) await p.screenshot({ path: path.join(OUT, `${slug(name)}-modal.png`) }).catch(() => {});
      // Leave the screen as it was: a dialog still open would cover the menu for the next step.
      if (row.modal) { await p.keyboard.press('Escape').catch(() => {}); await p.waitForTimeout(300); if (await p.$('div.fixed.inset-0.bg-black\\/50')) { await p.goto(`${ORIGIN}${url}`).catch(() => {}); await settle(); } }
    }
    result.screens.push(row);
    const bad = [row.overflowX && `OVERFLOW ${row.scrollWidth}>${row.innerWidth}`, row.tables.length && `TABLE`, row.counts.tapSmall && `tap<40:${row.counts.tapSmall}`, row.counts.tinyFont && `font<12:${row.counts.tinyFont}`, row.counts.clipped && `clipped:${row.counts.clipped}`, row.counts.cutOff && `CUTOFF:${row.counts.cutOff}`,
      row.modal && row.modal.found && (row.modal.tooTall && !row.modal.scrolls || row.modal.unreachable) && 'MODAL', row.modal && row.modal.found && row.modal.wide && 'MODALWIDE'].filter(Boolean).join(' ');
    console.log(`${LABEL} ${WIDTH} ${name.padEnd(28)} ${bad || 'ok'}`);
  };

  const menuButton = () => p.locator('button[aria-label="القائمة"]').first();
  const menuEntries = async () => {
    if (!(await menuButton().count())) return [];
    await menuButton().click(); await p.waitForTimeout(400);
    const items = await p.evaluate(() => { const panel = document.querySelector('nav div.md\\:hidden.overflow-y-auto, div.md\\:hidden.max-h-\\[70vh\\]'); return panel ? [...panel.querySelectorAll('button')].map(b => (b.innerText || '').trim().replace(/\s+/g, ' ').replace(/ \d+\+?$/, '')).filter(Boolean) : []; });
    await menuButton().click(); await p.waitForTimeout(250);
    return items;
  };

  if (SCREENS_FROM) {
    const known = JSON.parse(fs.readFileSync(path.join(SCREENS_FROM, LABEL, 'result.json'), 'utf8'));
    // Every screen is loaded --repeat times (default 1) and its speed is the median of the loads.
    const repeat = Number(arg('repeat', 1));
    const list = [{ name: 'landing', url: result.landing }, ...known.screens.filter(s => s.name !== 'landing' && s.url)];
    for (const s of list) {
      const runs = [];
      for (let i = 0; i < repeat; i++) {
        resetTrack(); const t0 = Date.now();
        await p.goto(`${ORIGIN}${s.url}`).catch(() => {}); await settle();
        runs.push(summarizeTrack(Date.now() - t0 - 700));
      }
      const speed = {};
      for (const k of ['settleMs', 'calls', 'kb', 'slowestMs', 'errors', 'failed']) speed[k] = median(runs.map(r => r[k]));
      speed.slowest = runs.sort((a, b) => a.slowestMs - b.slowestMs)[Math.floor(runs.length / 2)].slowest; speed.runs = repeat;
      await record(s.name, s.url, speed);
    }
  } else {
    await record('landing', result.landing);
    const entries = await menuEntries();
    result.menu = entries;
    // The phone menu itself, open.
    if (await menuButton().count()) {
      await menuButton().click(); await p.waitForTimeout(400);
      const m = await p.evaluate(measure, WIDTH); result.menuOpen = { tapSmall: m.tapSmall, tinyFont: m.tinyFont, overflowX: m.overflowX };
      if (flag('shots')) await p.screenshot({ path: path.join(OUT, '_menu-open.png') }).catch(() => {});
      await menuButton().click();
    }
    const only = arg('only', '').split(',').filter(Boolean);
    for (const entry of entries) {
      if (only.length && !only.includes(entry)) continue;
      await p.goto(`${ORIGIN}${result.landing}`).catch(() => {}); await settle();
      await menuButton().click().catch(() => {}); await p.waitForTimeout(300);
      resetTrack(); const tClick = Date.now();
      const clicked = await p.evaluate(label => { const panel = document.querySelector('div.md\\:hidden.max-h-\\[70vh\\]'); const b = panel && [...panel.querySelectorAll('button')].find(x => (x.innerText || '').trim().replace(/\s+/g, ' ').replace(/ \d+\+?$/, '') === label); if (b) { b.click(); return true; } return false; }, entry);
      if (!clicked) { result.screens.push({ name: entry, missing: true, counts: {}, tables: [], tapSmall: [], tinyFont: [], clipped: [], fixedCovers: [] }); console.log(`${LABEL} ${entry} MISSING`); continue; }
      await settle(); const speed = summarizeTrack(Date.now() - tClick - 700); await p.waitForTimeout(500);
      await record(entry, p.url().replace(ORIGIN, ''), speed);
    }
    // The person's own pages are behind the profile icon, not in the menu: the staff self-service screens.
    for (const key of only.length ? [] : ['staff_home', 'my_hr']) {
      await p.goto(`${ORIGIN}/dashboard/${key}`).catch(() => {}); await settle(); await p.waitForTimeout(500);
      if (p.url().includes(`/dashboard/${key}`)) await record(`ملفي (${key})`, `/dashboard/${key}`);
    }
  }
  fs.writeFileSync(path.join(OUT, 'result.json'), JSON.stringify(result, null, 1));
  const overflowing = result.screens.filter(s => s.overflowX || (s.culprits || []).length || (s.cutOff || []).length);
  console.log(`${LABEL} ${WIDTH}x${HEIGHT}: ${result.screens.length} screens, ${overflowing.length} overflow or cut off sideways${overflowing.length ? ': ' + overflowing.map(s => s.name).join(', ') : ''}`);
  await browser.close();
  process.exit(overflowing.length ? 1 : 0);
})().catch(e => { console.error('MOBILE CHECK FAILED', e); process.exit(2); });
