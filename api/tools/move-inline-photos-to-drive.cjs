#!/usr/bin/env node
'use strict';
// Move the client pictures still kept INSIDE the system to Google Drive and keep only the link
// («تترفع علي جوجل درايف وتبقي علي السيستم لينك فقط», 18 Nov 2026). The owner runs it on the
// server once Drive is set up and «اختبار الاتصال» in الإعدادات ← جوجل درايف is green.
//
//   node api/tools/move-inline-photos-to-drive.cjs [tenant-id]            dry run: counts, writes nothing
//   node api/tools/move-inline-photos-to-drive.cjs [tenant-id] --apply    upload and swap in the links
//   options: --limit=200 (rows per run; run again for the rest)
//
// What it looks at:
//   - subscribers.personal_photo_url / id_photo_url that are not a Drive link: a data: picture is
//     uploaded and replaced by its link; any other address is only listed (it is not fetched).
//   - payment_proofs.proof_image holding the picture itself (data:image/…) with no proof_url — the
//     transfer screenshots kept in the row while Drive was not set up. Uploaded; the proof gets the
//     link, proof_image is cleared, and the approved payment made from it (payments.transaction_id =
//     the proof's id) gets the link too. Pictures in the object bucket (storage:…) are counted only.
//
// With --apply, every row it changes is first written to move-inline-photos-backup-<time>.json in
// the current folder (the old values, pictures included), so a row can be put back by hand.
// One failure stops the run: the rows already moved stay moved, the rest are untouched.
require('dotenv').config();
const fs = require('node:fs');
const { pool } = require('../lib/db');
const { isConfigured, uploadImage, cleanDriveLink, describeDriveError, readConfig } = require('../lib/googleDrive');
const { inspectProofImageDataUrl } = require('../lib/uploadSafety');

const args = process.argv.slice(2);
const TENANT = args.find(a => !a.startsWith('--')) || process.env.DEFAULT_TENANT_ID || 'tenant-default';
const APPLY = args.includes('--apply');
const LIMIT = Math.max(1, Number((args.find(a => a.startsWith('--limit=')) || '').split('=')[1]) || 200);
const EXTENSION = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };
const COLUMNS = { personal_photo_url: 'صورة-شخصية', id_photo_url: 'صورة-البطاقة' };

async function toDrive(dataUrl, label) {
  const checked = inspectProofImageDataUrl(dataUrl, 8 * 1024 * 1024);
  const file = await uploadImage({
    name: `${label}.${EXTENSION[checked.declaredMime]}`,
    mimeType: checked.declaredMime,
    buffer: Buffer.from(String(dataUrl).split(',')[1].replace(/\s/g, ''), 'base64'),
  });
  const link = cleanDriveLink(file.url);
  if (!link) throw new Error(`Drive gave no usable link for ${label}`);
  return link;
}

(async () => {
  const [clientRows] = await pool.query(
    `SELECT id, client_code, name, personal_photo_url, id_photo_url FROM subscribers
      WHERE tenant_id = ? AND deleted_at IS NULL
        AND ((personal_photo_url IS NOT NULL AND personal_photo_url <> '' AND personal_photo_url NOT LIKE 'https://drive.google.com/%')
          OR (id_photo_url IS NOT NULL AND id_photo_url <> '' AND id_photo_url NOT LIKE 'https://drive.google.com/%'))
      LIMIT ?`, [TENANT, LIMIT]);
  const [[proofCount]] = await pool.query(
    `SELECT SUM(proof_image LIKE 'data:image/%') AS inline_rows, SUM(proof_image LIKE 'storage:%') AS bucket_rows
       FROM payment_proofs WHERE tenant_id = ? AND (proof_url IS NULL OR proof_url = '') AND proof_image IS NOT NULL`, [TENANT]);
  const [proofs] = await pool.query(
    `SELECT pp.id, pp.order_id, pp.proof_image, pp.submitted_at, o.customer_name
       FROM payment_proofs pp LEFT JOIN orders o ON o.id = pp.order_id AND o.tenant_id = pp.tenant_id
      WHERE pp.tenant_id = ? AND (pp.proof_url IS NULL OR pp.proof_url = '') AND pp.proof_image LIKE 'data:image/%'
      ORDER BY pp.submitted_at LIMIT ?`, [TENANT, LIMIT]);

  const clientWork = [];
  const otherAddresses = [];
  for (const row of clientRows) {
    for (const column of Object.keys(COLUMNS)) {
      const value = String(row[column] || '');
      if (!value || value.startsWith('https://drive.google.com/')) continue;
      if (value.startsWith('data:image/')) clientWork.push({ row, column, value });
      else otherAddresses.push(`${row.client_code || row.id}  ${column}  ${value.slice(0, 80)}`);
    }
  }

  console.log(`Tenant ${TENANT}${APPLY ? '  — APPLY' : '  — dry run, nothing is written'}`);
  console.log(`Client pictures kept inline: ${clientWork.length}`);
  console.log(`Client picture fields holding another address (listed, not moved): ${otherAddresses.length}`);
  for (const line of otherAddresses.slice(0, 50)) console.log(`  ${line}`);
  console.log(`Transfer screenshots kept in the row: ${Number(proofCount.inline_rows || 0)} (this run: ${proofs.length})`);
  console.log(`Transfer screenshots in the object bucket (left as they are): ${Number(proofCount.bucket_rows || 0)}`);

  if (!APPLY) {
    console.log('\nRun again with --apply to move them (after «اختبار الاتصال» is green).');
    return;
  }
  if (!clientWork.length && !proofs.length) { console.log('Nothing to move.'); return; }
  if (!isConfigured()) { console.error(`\n✗ ${describeDriveError({ code: 'DRIVE_NOT_CONFIGURED' })}`); process.exitCode = 1; return; }

  const backupFile = `move-inline-photos-backup-${Date.now()}.json`;
  fs.writeFileSync(backupFile, JSON.stringify({
    tenant: TENANT, at: new Date().toISOString(),
    subscribers: clientWork.map(({ row, column, value }) => ({ id: row.id, column, value })),
    payment_proofs: proofs.map(proof => ({ id: proof.id, proof_image: proof.proof_image })),
  }));
  console.log(`\nBackup of the old values: ${backupFile}`);

  let moved = 0;
  try {
    for (const { row, column, value } of clientWork) {
      const link = await toDrive(value, `${COLUMNS[column]}-${row.client_code || row.id}`);
      await pool.query(`UPDATE subscribers SET ${column} = ? WHERE tenant_id = ? AND id = ? AND ${column} = ?`, [link, TENANT, row.id, value]);
      moved += 1;
    }
    for (const proof of proofs) {
      const who = String(proof.customer_name || proof.order_id || proof.id).replace(/[^\p{L}\p{N}_-]/gu, '').slice(0, 40);
      const link = await toDrive(proof.proof_image, `صورة-التحويل-${who}-${new Date(proof.submitted_at || Date.now()).toISOString().slice(0, 10)}`);
      const conn = await pool.getConnection();
      try {
        await conn.beginTransaction();
        await conn.query(
          "UPDATE payment_proofs SET proof_url = ?, proof_image = NULL WHERE tenant_id = ? AND id = ? AND (proof_url IS NULL OR proof_url = '')",
          [link, TENANT, proof.id]);
        await conn.query("UPDATE payments SET proof_url = ? WHERE tenant_id = ? AND transaction_id = ? AND (proof_url IS NULL OR proof_url = '')",
          [link, TENANT, proof.id]);
        await conn.commit();
      } catch (error) { await conn.rollback().catch(() => {}); throw error; } finally { conn.release(); }
      moved += 1;
    }
  } catch (error) {
    const config = readConfig();
    console.error(`\n✗ Stopped after ${moved}: ${error.code ? describeDriveError(error, { mode: config.mode, email: config.email }) : error.message}`);
    process.exitCode = 1;
    return;
  }
  console.log(`\n✓ Moved ${moved} picture(s) to Drive.${clientWork.length + proofs.length >= LIMIT ? ' Run again for the rest.' : ''}`);
})().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => pool.end());
