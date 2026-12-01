#!/usr/bin/env node
'use strict';
/**
 * The paid certificates that cannot move because their data is incomplete: what each one lacks, who asks the client for it, and what the system already holds elsewhere
 * for a person to confirm. A report only — it writes nothing but the CSV named with --out, and prints where a value is, never the value.
 *
 *   node tools/certificate-data-gaps.cjs [--status=PAID] [--out=gaps.csv]
 */
require('dotenv').config();
const fs = require('fs');
const { pool } = require('../lib/db');
const { DATES_JOIN, itemOfRequest, missingCertificateData } = require('../lib/certificateData');
const { certificateName } = require('../lib/certificateEnglish');

async function gaps(db, tenantId, status = 'PAID') {
  const [rows] = await db.query(
    `SELECT cr.id, cr.certificate_code, cr.type, cr.subscriber_id, cr.course_id, cr.bundle_id, cr.id_number, cr.shipping_address, cr.collection_party,
            s.client_code, s.branch, s.nationality, s.personal_photo_url, s.id_photo_url, s.assigned_cs_id, s.assigned_sales_id,
            CASE WHEN cr.subscriber_id IS NULL THEN cr.name_en ELSE s.name_en END AS name_en,
            CASE WHEN cr.subscriber_id IS NULL THEN cr.id_number ELSE s.national_id END AS national_id,
            ccd.start_date, ccd.end_date,
            COALESCE(cs.name, s.assigned_cs_name) AS cs_name, COALESCE(ss.name, s.assigned_sales_name) AS sales_name
       FROM certificate_requests cr
       LEFT JOIN subscribers s ON s.id=cr.subscriber_id AND s.tenant_id=cr.tenant_id
       LEFT JOIN staff cs ON cs.id=s.assigned_cs_id AND cs.tenant_id=cr.tenant_id
       LEFT JOIN staff ss ON ss.id=s.assigned_sales_id AND ss.tenant_id=cr.tenant_id
       ${DATES_JOIN}
      WHERE cr.tenant_id=? AND cr.status=? ORDER BY cr.requested_at`, [tenantId, status]);
  const ids = [...new Set(rows.map(row => row.subscriber_id).filter(Boolean))];
  const of = async (sql) => {
    const bySubscriber = new Map();
    if (!ids.length) return bySubscriber;
    const [found] = await db.query(sql, [tenantId, ids]);
    for (const row of found) bySubscriber.set(row.subscriber_id, [...(bySubscriber.get(row.subscriber_id) || []), row]);
    return bySubscriber;
  };
  const requests = await of('SELECT subscriber_id, id, name_en, id_number, shipping_address FROM certificate_requests WHERE tenant_id=? AND subscriber_id IN (?)');
  const completions = await of('SELECT subscriber_id, course_id, cert_name_en, cert_start_date, cert_end_date FROM course_completions WHERE tenant_id=? AND subscriber_id IN (?)');
  const rounds = await of('SELECT a.subscriber_id, r.code, r.course_id, r.start_date FROM daqqi_attendees a JOIN daqqi_rounds r ON r.id=a.round_id AND r.tenant_id=a.tenant_id WHERE a.tenant_id=? AND a.subscriber_id IN (?)');
  return rows.map(row => {
    const missing = missingCertificateData({ nameEn: row.name_en, idNumber: row.national_id, nationality: row.nationality, start: row.start_date, end: row.end_date });
    if (!String(row.shipping_address || '').trim()) missing.push('عنوان الشحن');
    if (!row.personal_photo_url) missing.push('الصورة الشخصية');
    if (!row.id_photo_url) missing.push('صورة البطاقة');
    const mine = list => list.get(row.subscriber_id) || [];
    const elsewhere = [];
    if (!certificateName(row.name_en)) {
      if (mine(requests).some(other => certificateName(other.name_en))) elsewhere.push('اسم إنجليزي على طلب شهادة تاني');
      if (mine(completions).some(other => certificateName(other.cert_name_en))) elsewhere.push('اسم إنجليزي على شهادة صادرة');
    }
    if (!row.national_id && mine(requests).some(other => String(other.id_number || '').trim())) elsewhere.push('رقم هوية على طلب شهادة');
    if (!row.start_date || !row.end_date) {
      if (mine(completions).some(other => other.course_id === row.course_id && (other.cert_start_date || other.cert_end_date))) elsewhere.push('تواريخ على شهادة صادرة لنفس الكورس');
      const round = mine(rounds).find(other => row.course_id && other.course_id === row.course_id);
      if (round) elsewhere.push(`بداية من روند ${round.code}`);
    }
    if (!String(row.shipping_address || '').trim() && mine(requests).some(other => String(other.shipping_address || '').trim())) elsewhere.push('عنوان على طلب شهادة تاني');
    const owner = row.cs_name ? `خدمة العملاء/التحصيل: ${row.cs_name}` : row.sales_name ? `مبيعات: ${row.sales_name}` : row.branch === 'DAQQI' ? 'مكتب الدقي' : 'مالوش مسئول';
    return { id: row.id, code: row.certificate_code, type: row.type, client: row.client_code, item: itemOfRequest(row), missing, elsewhere, owner };
  }).filter(row => row.missing.length);
}

module.exports = { gaps };

if (require.main === module) {
  const arg = name => (process.argv.find(value => value.startsWith(`--${name}=`)) || '').slice(name.length + 3);
  const tenantId = arg('tenant') || process.env.DEFAULT_TENANT_ID || 'tenant-default';
  (async () => {
    const rows = await gaps(pool, tenantId, arg('status') || 'PAID');
    const tally = new Map(); const owners = new Map();
    for (const row of rows) {
      for (const field of row.missing) tally.set(field, (tally.get(field) || 0) + 1);
      owners.set(row.owner, (owners.get(row.owner) || 0) + 1);
      console.log([row.id, row.code || '', row.client || '', row.owner, row.missing.join(' + '), row.elsewhere.join(' + ') || '—'].join('\t'));
    }
    console.log(`\n${rows.length} certificate(s) with missing data`);
    for (const [name, n] of [...tally].sort((a, b) => b[1] - a[1])) console.log(`  ${n}\t${name}`);
    console.log('who asks the client:');
    for (const [name, n] of [...owners].sort((a, b) => b[1] - a[1])) console.log(`  ${n}\t${name}`);
    const out = arg('out');
    if (out) {
      const cell = value => `"${String(value ?? '').replace(/^[=+\-@]/, "'$&").replace(/"/g, '""')}"`;
      const lines = [['الطلب', 'الكود', 'العميل', 'المسئول', 'الناقص', 'موجود في'], ...rows.map(row => [row.id, row.code, row.client, row.owner, row.missing.join(' + '), row.elsewhere.join(' + ')])];
      fs.writeFileSync(out, String.fromCharCode(0xfeff) + lines.map(line => line.map(cell).join(',')).join('\r\n'));
      console.log(`written: ${out}`);
    }
  })().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end().catch(() => {}));
}
