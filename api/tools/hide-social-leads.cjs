#!/usr/bin/env node
'use strict';

/**
 * «عملاء السوشيال» (28 Nov 2026): whoever writes on Messenger, WhatsApp or Instagram is a contact of his own tab in «قاعدة العملاء», not a lead
 * of «العملاء المحتملين». New contacts are made hidden from the first message (lib/messenger.js, lib/whatsappInbound.js). The ones made BEFORE that
 * are still ordinary shown leads. This moves the untouched ones — status «new», shown, never added by a rep — to the tab, by hiding them.
 * A lead a rep has worked (any other status) stays where it is.
 *
 *   node tools/hide-social-leads.cjs                        # the report: how many, by channel. Writes nothing.
 *   node tools/hide-social-leads.cjs --apply                # hide them; a JSON backup of the ids is written first
 *   node tools/hide-social-leads.cjs --undo <backup.json>   # show them again
 *
 * Reads the .env beside it (the server's own, when run on the server).
 */

const fs = require('fs');
const path = require('path');
require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
const mysql = require('mysql2/promise');

const SOURCES = ['messenger_inbound', 'instagram_inbound', 'whatsapp_inbound'];
const APPLY = process.argv.includes('--apply');
const undoIndex = process.argv.indexOf('--undo');
const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';

(async () => {
  const db = await mysql.createConnection({
    host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER,
    password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
  });
  try {
    if (undoIndex > -1) {
      const ids = JSON.parse(fs.readFileSync(process.argv[undoIndex + 1], 'utf8')).ids;
      const [result] = await db.query('UPDATE leads SET hidden=0, updated_at=NOW() WHERE tenant_id=? AND id IN (?) AND hidden=1', [TENANT, ids]);
      console.log(`shown again: ${result.affectedRows} of ${ids.length}`);
      return;
    }
    const [rows] = await db.query(
      `SELECT l.id, l.source, l.status FROM leads l
        WHERE l.tenant_id=? AND l.source IN (?) AND l.hidden=0 AND l.deleted_at IS NULL AND l.merged_into_lead_id IS NULL
          AND NOT EXISTS (SELECT 1 FROM social_contact_adds a WHERE a.tenant_id=l.tenant_id AND a.lead_id=l.id)`,
      [TENANT, SOURCES]);
    const untouched = rows.filter(row => String(row.status || '').trim().toLowerCase() === 'new');
    const count = list => SOURCES.map(source => `${source}: ${list.filter(row => row.source === source).length}`).join(' · ');
    console.log(`shown social leads: ${rows.length} (${count(rows)})`);
    console.log(`untouched («new») — these move to «عملاء السوشيال»: ${untouched.length} (${count(untouched)})`);
    console.log(`worked by a rep — stay where they are: ${rows.length - untouched.length}`);
    if (!APPLY) { console.log('\nreport only — nothing was written. Add --apply to hide the untouched ones.'); return; }
    if (!untouched.length) { console.log('nothing to do.'); return; }
    const backup = path.join(process.cwd(), `hide-social-leads-backup-${Date.now()}.json`);
    fs.writeFileSync(backup, JSON.stringify({ ids: untouched.map(row => row.id) }));
    const [result] = await db.query('UPDATE leads SET hidden=1, updated_at=NOW() WHERE tenant_id=? AND id IN (?) AND hidden=0', [TENANT, untouched.map(row => row.id)]);
    console.log(`hidden: ${result.affectedRows}. backup: ${backup}   (undo: node tools/hide-social-leads.cjs --undo ${backup})`);
  } finally {
    await db.end();
  }
})().catch(error => { console.error(error.message); process.exit(1); });
