#!/usr/bin/env node
'use strict';

/**
 * F2 (review of 25 Nov 2026) — Paymob callbacks against order status: «paid» before the processing finished. READ-ONLY: the connection is set to a read-only
 * transaction and only SELECTs are sent; nothing is written, nothing is deleted.
 *
 *   node tools/paymob-callbacks-vs-orders.cjs                 # the last 90 days, the first 15 examples of each finding
 *   node tools/paymob-callbacks-vs-orders.cjs --days=400 --examples=40
 *
 * A card order that Paymob finishes becomes PAID together with a payments row `paymob-<order id>`, the course access and the receipt, in one transaction
 * (lib/paymobFinalise.js). Findings:
 *   1. PAID with no live payments row             — the order says paid, the books have nothing (the «paid before processing» case)
 *   2. a live paymob payment whose order is not PAID — the books have money the order does not show
 *   3. PAID but the amounts differ                 — the order's amount (or its fixed EGP charge) against the payment's
 *   4. PAID course/bundle order, no enrolment      — paid, and the client holds no access to what they bought
 *   5. PENDING with a Paymob transaction, older than 1 hour — the callback arrived and the order was never finalised
 * Reads the .env beside it.
 */

const path = require('path');
const API_ROOT = path.join(__dirname, '..');
require('dotenv').config({ path: path.join(API_ROOT, '.env') });
const mysql = require('mysql2/promise');

const arg = (name, fallback) => { const hit = process.argv.find(item => item.startsWith(`--${name}=`)); return hit ? hit.slice(name.length + 3) : fallback; };
const DAYS = Math.max(1, Number.parseInt(arg('days', '90'), 10) || 90);
const EXAMPLES = Math.max(1, Math.min(200, Number.parseInt(arg('examples', '15'), 10) || 15));
const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';

// Paymob orders: those a checkout opened at Paymob (paymob_order_links, written when the payment window is created) or that already have their paymob-<id> payment.
// payment_method says nothing — every order defaults to CARD.
const CARD = "(o.id IN (SELECT order_id FROM paymob_order_links WHERE tenant_id = o.tenant_id) OR EXISTS (SELECT 1 FROM payments pp WHERE pp.tenant_id = o.tenant_id AND pp.id = CONCAT('paymob-', o.id)))";

(async () => {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER,
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  });
  await db.query('SET SESSION TRANSACTION READ ONLY');
  const since = `o.created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${DAYS} DAY)`;
  const show = (title, total, rows) => {
    console.log(`\n${title}: ${total}`);
    for (const row of rows) console.log('   ', JSON.stringify(row));
  };

  const findings = [
    ['1. PAID, no live payments row', `
      FROM orders o
      WHERE o.tenant_id = ? AND o.deleted_at IS NULL AND UPPER(o.status) = 'PAID' AND ${CARD} AND ${since}
        AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.tenant_id = o.tenant_id AND p.deleted_at IS NULL
                          AND (p.id = CONCAT('paymob-', o.id) OR (o.transaction_id IS NOT NULL AND p.transaction_id = o.transaction_id)))`,
      'o.id, o.type, o.amount, o.currency, o.status, o.transaction_id, o.customer_email, o.paid_at, o.created_at'],
    ['2. a live paymob payment whose order is not PAID', `
      FROM payments p
      LEFT JOIN orders o ON o.id = REPLACE(p.id, 'paymob-', '') AND o.tenant_id = p.tenant_id
      WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.id LIKE 'paymob-%' AND p.created_at >= DATE_SUB(UTC_TIMESTAMP(), INTERVAL ${DAYS} DAY)
        AND (o.id IS NULL OR UPPER(o.status) <> 'PAID') AND p.status IN ('paid','confirmed')`,
      'p.id, p.amount, p.currency, p.status, p.created_at, o.id AS order_id, o.status AS order_status'],
    ['3. PAID, the amounts differ', `
      FROM orders o
      JOIN payments p ON p.tenant_id = o.tenant_id AND p.id = CONCAT('paymob-', o.id) AND p.deleted_at IS NULL
      WHERE o.tenant_id = ? AND o.deleted_at IS NULL AND UPPER(o.status) = 'PAID' AND ${since}
        AND ABS(p.amount - o.amount) > 0.01 AND NOT (o.charge_amount IS NOT NULL AND ABS(p.amount - o.charge_amount) <= 0.01)`,
      'o.id, o.amount, o.currency, o.charge_amount, o.charge_currency, p.amount AS payment_amount, p.currency AS payment_currency'],
    ['4. PAID course/bundle order, no enrolment', `
      FROM orders o
      WHERE o.tenant_id = ? AND o.deleted_at IS NULL AND UPPER(o.status) = 'PAID' AND ${CARD} AND ${since}
        AND LOWER(o.type) IN ('course','bundle') AND o.subscriber_id IS NOT NULL
        AND NOT EXISTS (SELECT 1 FROM enrollments e WHERE e.tenant_id = o.tenant_id AND e.subscriber_id = o.subscriber_id
                          AND (e.course_id = COALESCE(o.course_id, o.item_id) OR LOWER(o.type) = 'bundle'))`,
      'o.id, o.type, o.item_id, o.subscriber_id, o.amount, o.paid_at'],
    ['5. PENDING with a Paymob transaction, older than 1 hour', `
      FROM orders o
      WHERE o.tenant_id = ? AND o.deleted_at IS NULL AND UPPER(o.status) = 'PENDING' AND o.transaction_id IS NOT NULL AND o.transaction_id <> ''
        AND ${CARD} AND ${since} AND o.created_at < DATE_SUB(UTC_TIMESTAMP(), INTERVAL 1 HOUR)`,
      'o.id, o.type, o.amount, o.currency, o.transaction_id, o.customer_email, o.created_at'],
  ];

  console.log(`Paymob callbacks vs orders — tenant ${TENANT}, last ${DAYS} days (read-only)`);
  for (const [title, from, columns] of findings) {
    try {
      const [[count]] = await db.query(`SELECT COUNT(*) AS n ${from}`, [TENANT]);
      const [rows] = Number(count.n) ? await db.query(`SELECT ${columns} ${from} ORDER BY 1 DESC LIMIT ${EXAMPLES}`, [TENANT]) : [[]];
      show(title, Number(count.n), rows);
    } catch (error) {
      console.log(`\n${title}: could not be read (${error.message})`);
    }
  }
  await db.end();
})().catch(error => { console.error(error.message); process.exit(1); });
