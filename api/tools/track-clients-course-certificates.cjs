#!/usr/bin/env node
'use strict';

/**
 * Read-only. 19 Nov 2026, «أي مسار يطلع شهادة واحدة بالمسار كله»: the certificates already issued or asked for ONE COURSE of a track the client booked —
 * from before the rule. Nothing is changed or deleted; the owner decides what to do with each.
 *
 *   node tools/track-clients-course-certificates.cjs [tenant-id]
 *
 * Lists the institute certificates (course_completions) and the certificate requests (certificate_requests) per client, with the track they belong to.
 */
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const { pool } = require('../lib/db');
const { trackOfCourseMap } = require('../lib/trackCertificates');

const TENANT = process.argv[2] || process.env.DEFAULT_TENANT_ID || 'tenant-default';

(async () => {
  const trackOf = await trackOfCourseMap(pool, { tenantId: TENANT });
  const [completions] = await pool.query(
    `SELECT cc.subscriber_id, cc.course_id, cc.certificate_code, cc.completed_at, s.name, s.client_code, COALESCE(NULLIF(c.title_ar, ''), c.title) AS course
       FROM course_completions cc
       JOIN subscribers s ON s.id = cc.subscriber_id AND s.tenant_id = cc.tenant_id
       LEFT JOIN courses c ON c.id = cc.course_id AND c.tenant_id = cc.tenant_id
      WHERE cc.tenant_id = ? AND cc.status = 'active'`, [TENANT]);
  const [requests] = await pool.query(
    `SELECT cr.subscriber_id, cr.course_id, cr.type, cr.status, cr.certificate_code, s.name, s.client_code, COALESCE(NULLIF(c.title_ar, ''), c.title) AS course
       FROM certificate_requests cr
       JOIN subscribers s ON s.id = cr.subscriber_id AND s.tenant_id = cr.tenant_id
       LEFT JOIN courses c ON c.id = cr.course_id AND c.tenant_id = cr.tenant_id
      WHERE cr.tenant_id = ? AND cr.course_id IS NOT NULL`, [TENANT]);
  const [bundles] = await pool.query('SELECT id, title FROM bundles WHERE tenant_id=?', [TENANT]);
  const trackName = new Map(bundles.map(row => [row.id, row.title]));
  const inTrack = row => trackOf.get(`${row.subscriber_id}|${row.course_id}`);
  const issued = completions.filter(inTrack);
  const asked = requests.filter(inTrack);
  console.log(`شهادات معهد لكورس جوه مسار العميل حاجزه: ${issued.length}`);
  for (const row of issued) console.log(['', row.client_code || '—', row.name, row.course, `المسار: ${trackName.get(inTrack(row)) || inTrack(row)}`, row.certificate_code].join(' | '));
  console.log(`\nطلبات شهادات لكورس جوه مسار العميل حاجزه: ${asked.length}`);
  for (const row of asked) console.log(['', row.client_code || '—', row.name, row.course, `المسار: ${trackName.get(inTrack(row)) || inTrack(row)}`, row.type, row.status, row.certificate_code].join(' | '));
  console.log('\nللقراءة بس — مفيش حاجة اتغيرت.');
})()
  .catch(error => { console.error(error.message); process.exitCode = 1; })
  .finally(() => pool.end().catch(() => {}));
