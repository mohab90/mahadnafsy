#!/usr/bin/env node
'use strict';

/**
 * Where the site and the panel price the same course differently, and the courses that are there twice (2 Dec 2026 live test: «مدخل علم النفس الايجابيى» was
 * 4,800 on one and 3,800 on the other, and «علم النفس الإيجابي» is a second course of nearly the same name). READ-ONLY: it lists, it changes nothing.
 *
 * The online price itself has one home: the course's price columns and its «أونلاين — مصريين» tier are written together (lib/priceTiers.js). What can still
 * differ is the DISCOUNT: the site takes its discount rules and offers off the price (lib/effectivePrice.js), the booking dialog offers the tier's own
 * «سعر الخصم». Each row says the three figures, so the owner decides which is the real one and sets the other to match.
 *
 *   node tools/price-sources-report.cjs        # reads the .env beside it
 */

const path = require('path');
const { foldText } = require('../lib/searchText');

/** { differ: [{ type, id, title, columnPrice, tierPrice, tierDiscount, sitePrice }], duplicates: [[{ type, id, title }...]] }. Pure over what it is handed. */
function comparePrices({ items, catalog, publicPrices }) {
  const differ = [];
  for (const item of items) {
    const tier = (catalog[item.type]?.[item.id]?.tiers || []).find(entry => entry.key === 'ONLINE_EGYPT') || {};
    const site = publicPrices.items?.[`${item.type}:${item.id}`]?.EGP;
    const columnPrice = Number(item.price_egp) || 0;
    const tierPrice = tier.price == null ? null : Number(tier.price);
    const tierDiscount = tier.discountPrice == null ? null : Number(tier.discountPrice);
    const sitePrice = site ? Number(site.price) : null;
    const panelFigures = [tierPrice, tierDiscount].filter(value => value != null);
    const agrees = sitePrice == null || panelFigures.includes(sitePrice);
    if (!agrees || (tierPrice != null && tierPrice !== columnPrice)) {
      differ.push({ type: item.type, id: item.id, title: item.title, columnPrice, tierPrice, tierDiscount, sitePrice });
    }
  }
  const byName = new Map();
  for (const item of items) {
    const name = foldText(item.title).replace(/^ال/, '').replace(/\s+ال/g, ' ').replace(/\s+/g, ' ').trim();
    if (!byName.has(name)) byName.set(name, []);
    byName.get(name).push({ type: item.type, id: item.id, title: item.title });
  }
  const duplicates = [...byName.values()].filter(group => group.length > 1);
  return { differ, duplicates };
}

module.exports = { comparePrices };

if (require.main === module) {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const { pool } = require('../lib/db');
  const { listCatalogPricing } = require('../lib/priceTiers');
  const { loadPublicPrices } = require('../routes/public-pricing');
  const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
  (async () => {
    const [courses] = await pool.query("SELECT 'course' AS type, id, COALESCE(NULLIF(title_ar,''), title) AS title, price_egp FROM courses WHERE tenant_id=? AND deleted_at IS NULL", [TENANT]);
    const [bundles] = await pool.query("SELECT 'bundle' AS type, id, title, price_egp FROM bundles WHERE tenant_id=? AND deleted_at IS NULL", [TENANT]);
    const { differ, duplicates } = comparePrices({ items: [...courses, ...bundles], catalog: await listCatalogPricing(pool, TENANT), publicPrices: await loadPublicPrices(TENANT) });
    console.log(`site vs panel — ${differ.length} items differ (read-only; nothing is changed)`);
    for (const row of differ) {
      console.log(`  ${row.type} ${String(row.title).padEnd(40)} column ${row.columnPrice}  tier ${row.tierPrice ?? '—'}  tier discount ${row.tierDiscount ?? '—'}  site ${row.sitePrice ?? '—'}  (${row.id})`);
    }
    console.log(`\nthe same name twice — ${duplicates.length}`);
    for (const group of duplicates) console.log(`  ${group.map(item => `${item.type} «${item.title}» (${item.id})`).join('  |  ')}`);
    await pool.end();
  })().catch(error => { console.error(error.message); process.exit(1); });
}
