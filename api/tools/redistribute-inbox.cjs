#!/usr/bin/env node
'use strict';
/**
 * After «صندوق الرسائل» became a permission of its own (26 Nov 2026): the open conversations held by someone who is no longer an inbox
 * agent (a sales rep without the box, Hazem, a supervisor) would sit where no agent can see them. This frees them and gives them out to
 * the agents, each to whoever holds the fewest — the same distribution new conversations take (lib/inboxThreads.js). With --keep-out it
 * also records the staff ids kept out of the distribution (the Meta review account).
 *
 *   node tools/redistribute-inbox.cjs [--tenant tenant-default] [--keep-out <staffId,…>]          dry run: what would move
 *   node tools/redistribute-inbox.cjs --apply [--keep-out <staffId,…>]                           does it, after a JSON backup
 */
require('dotenv').config({ path: require('path').join(__dirname, '..', '.env') });
const fs = require('fs');
const path = require('path');
const { pool } = require('../lib/db');
const { inboxStaff, distributeWaiting } = require('../lib/inboxThreads');
const { saveTeamInboxSettings, teamInboxSettings } = require('../lib/teamInboxSettings');

const arg = name => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : null; };
const tenantId = arg('--tenant') || 'tenant-default';
const apply = process.argv.includes('--apply');
const keepOut = (arg('--keep-out') || '').split(',').map(s => s.trim()).filter(Boolean);

(async () => {
  const agents = await inboxStaff(pool, tenantId);
  const settings = await teamInboxSettings(tenantId);
  const kept = new Set([...(settings.noAutoAssignStaffIds || []), ...keepOut]);
  const agentIds = new Set(agents.map(row => row.id));
  console.log(`agents: ${agents.map(row => `${row.name}${kept.has(row.id) ? ' (kept out of the distribution)' : ''}`).join('، ') || 'none'}`);
  const [held] = await pool.query(
    `SELECT t.id, t.assigned_staff_id, s.name FROM inbox_threads t LEFT JOIN staff s ON s.id = t.assigned_staff_id AND s.tenant_id = t.tenant_id
      WHERE t.tenant_id=? AND t.status='open' AND t.assigned_staff_id IS NOT NULL`, [tenantId]);
  const stray = held.filter(row => !agentIds.has(row.assigned_staff_id) || kept.has(row.assigned_staff_id));
  const byHolder = stray.reduce((acc, row) => ({ ...acc, [row.name || row.assigned_staff_id]: (acc[row.name || row.assigned_staff_id] || 0) + 1 }), {});
  const [[waiting]] = await pool.query("SELECT COUNT(*) AS n FROM inbox_threads WHERE tenant_id=? AND status='open' AND assigned_staff_id IS NULL", [tenantId]);
  console.log(`open conversations held by someone who is not an agent: ${stray.length}`, byHolder);
  console.log(`open conversations nobody holds: ${Number(waiting.n)}`);
  if (!apply) { console.log('DRY RUN — nothing written'); await pool.end(); return; }

  const backupDir = fs.existsSync('/root/tool-backups-23nov') ? '/root/tool-backups-23nov' : path.join(__dirname, '..');
  const backup = path.join(backupDir, `inbox-assignments-before-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  fs.writeFileSync(backup, JSON.stringify({ settings, held }, null, 1));
  console.log('backup:', backup);
  if (keepOut.length) await saveTeamInboxSettings(tenantId, { noAutoAssignStaffIds: [...kept] });
  for (const row of stray) {
    await pool.query("UPDATE inbox_threads SET assigned_staff_id=NULL, assigned_at=NULL WHERE tenant_id=? AND id=? AND assigned_staff_id=?", [tenantId, row.id, row.assigned_staff_id]);
  }
  const given = await distributeWaiting(pool, tenantId, 5000);
  const [after] = await pool.query(
    `SELECT s.name, COUNT(*) AS n FROM inbox_threads t JOIN staff s ON s.id = t.assigned_staff_id AND s.tenant_id = t.tenant_id
      WHERE t.tenant_id=? AND t.status='open' GROUP BY s.name ORDER BY n DESC`, [tenantId]);
  console.log(`given out: ${given}`);
  for (const row of after) console.log(`  ${row.name}: ${row.n}`);
  await pool.end();
})().catch(error => { console.error('failed:', error.message); process.exit(1); });
