#!/usr/bin/env node
'use strict';

/**
 * 25 Nov 2026, the owner: «امسح كل الشهادات اللى قبل سنه 26 … سيب بس من يوم 1-1-2026 … امسحهم تماما كشهادات انما كعملاء لاء».
 *
 * «شهادات المعهد» are the rows of course_completions (routes/instituteCertificates.js): one per client and course or track, its code (certificate_code) is what
 * the public verification page looks up, and its date is completed_at — «اتصدرت» on the desk, the date printed on the certificate, stored in UTC. This deletes
 * every one dated before 1 Jan 2026 in Cairo (completed_at < 2025-12-31 22:00 UTC), whatever its state (active, revoked, soft-deleted), and with it what is the
 * certificate's own: its lifecycle events (certificate_lifecycle_events) and the link a Dokki request item kept to it (dokki_certificate_request_items.completion_id,
 * set to NULL — the request and its item stay). Nothing else is touched: no client, payment, enrolment, Dokki request, additional/external certificate
 * (certificate_requests), lead or activity row. A certificate has no file of its own — its page is drawn when asked for — so there are no files to remove.
 *
 * Each deleted (client, course) is written to purged_institute_certificates (migration 450), which the hourly sweep (lib/instituteCertificates.js) skips, so the
 * certificate is not issued again dated today. After the delete the public check of its code (/api/certificates/verify/:code and /api/completions/verify/:code)
 * answers 404 «الشهادة غير موجودة», as for a code that never existed; the client's account no longer lists it.
 *
 *   node tools/delete-institute-certificates-before-2026.cjs                     # dry run: the counts — nothing is written
 *   node tools/delete-institute-certificates-before-2026.cjs --apply [--backup <file>] [--batch 500]
 *   node tools/delete-institute-certificates-before-2026.cjs --undo <backup file> [--apply]
 *   --tenant <id> (default DEFAULT_TENANT_ID, else tenant-default) or --all-tenants
 *
 * --apply writes every row it will delete (the certificates, their lifecycle events and the Dokki links) to the backup file FIRST and refuses to start if it
 * cannot; then deletes in batches (one transaction each, --batch rows, default 500), each batch with an audit row (institute_certificate.purged) on the audit
 * chain — AUDIT_HMAC_SECRET or AUDIT_HMAC_SECRET_FILE as the API uses; with neither on production the first audit row fails and nothing is deleted.
 * It refuses to run when migration 450 is not applied, or when another table holds a completion_id pointing at a certificate it would delete.
 * Running it twice changes nothing the second time. Reads the .env beside the api. Never run on production without the owner.
 */

const fs = require('fs');
const path = require('path');

const ACTOR = 'tool:delete-institute-certificates-before-2026';
const KEEP_FROM_DAY = '2026-01-01';
const DATE_TYPES = new Set(['date', 'datetime', 'timestamp', 'time']);
const KNOWN_DEPENDENTS = new Set(['certificate_lifecycle_events', 'dokki_certificate_request_items']);
const CHUNK = 1000;

/** Midnight of a Cairo day as the UTC 'YYYY-MM-DD HH:MM:SS' the database holds (Cairo is UTC+2 in winter; worked out, not assumed). */
function cairoMidnightUtc(day) {
  const guess = new Date(`${day}T00:00:00Z`);
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'Africa/Cairo', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(guess).filter(part => part.type !== 'literal').map(part => [part.type, Number(part.value)]));
  const offset = Date.UTC(parts.year, parts.month - 1, parts.day, parts.hour, parts.minute, parts.second) - guess.getTime();
  return new Date(guess.getTime() - offset).toISOString().slice(0, 19).replace('T', ' ');
}
const CUTOFF_UTC = cairoMidnightUtc(KEEP_FROM_DAY);

/** The Cairo year of a stored UTC 'YYYY-MM-DD HH:MM:SS'. */
const cairoYear = utc => new Intl.DateTimeFormat('en-US', { timeZone: 'Africa/Cairo', year: 'numeric' }).format(new Date(`${String(utc).replace(' ', 'T')}Z`));

const chunks = (list, size = CHUNK) => Array.from({ length: Math.ceil(list.length / size) }, (_, index) => list.slice(index * size, (index + 1) * size));
const tenantWhere = (tenant, alias = 'cc') => (tenant ? ` AND ${alias}.tenant_id = ?` : '');
const tenantParams = tenant => (tenant ? [tenant] : []);

/** Every certificate dated before the cut, with what the summary is counted from. */
async function loadDoomed(db, tenant) {
  const [rows] = await db.query(
    `SELECT cc.id, cc.tenant_id, cc.subscriber_id, cc.course_id, cc.certificate_code, CAST(cc.completed_at AS CHAR) AS completed_at, cc.status,
            cc.deleted_at IS NOT NULL AS soft_deleted, cc.downloaded_at IS NOT NULL AS downloaded, cc.printed_at IS NOT NULL AS printed,
            COALESCE(s.branch, '—') AS branch, s.id IS NULL AS client_gone,
            ((b.id IS NOT NULL AND c.id IS NULL) OR (b.id IS NULL AND c.id IS NULL AND cc.item_is_track = 1)) AS is_track
       FROM course_completions cc
       LEFT JOIN subscribers s ON s.id = cc.subscriber_id AND s.tenant_id = cc.tenant_id
       LEFT JOIN courses c ON c.id = cc.course_id AND c.tenant_id = cc.tenant_id
       LEFT JOIN bundles b ON b.id = cc.course_id AND b.tenant_id = cc.tenant_id
      WHERE cc.completed_at < ?${tenantWhere(tenant)}
      ORDER BY cc.completed_at, cc.id`, [CUTOFF_UTC, ...tenantParams(tenant)]);
  return rows;
}

/** Tables (other than course_completions) with a completion_id column: the known two, and any other the tool must not leave pointing at nothing. */
async function dependentTables(db) {
  const [rows] = await db.query(
    "SELECT TABLE_NAME AS name FROM information_schema.columns WHERE table_schema = DATABASE() AND column_name = 'completion_id' AND table_name <> 'course_completions'");
  return rows.map(row => row.name);
}

async function countWhereIn(db, table, column, ids) {
  let total = 0;
  for (const part of chunks(ids)) {
    const [[row]] = await db.query(`SELECT COUNT(*) AS n FROM \`${table}\` WHERE \`${column}\` IN (?)`, [part]);
    total += Number(row.n);
  }
  return total;
}

const tally = (rows, key) => {
  const out = {};
  for (const row of rows) { const k = key(row); out[k] = (out[k] || 0) + 1; }
  return Object.fromEntries(Object.entries(out).sort(([a], [b]) => String(a).localeCompare(String(b))));
};

/** What a run would do, counted: by year, branch, kind and state, and what depends on the certificates. */
async function inventory(db, tenant) {
  const doomed = await loadDoomed(db, tenant);
  const ids = doomed.map(row => row.id);
  const [[kept]] = await db.query(`SELECT COUNT(*) AS n FROM course_completions cc WHERE cc.completed_at >= ?${tenantWhere(tenant)}`, [CUTOFF_UTC, ...tenantParams(tenant)]);
  const tables = await dependentTables(db);
  const dependents = {};
  for (const table of tables) dependents[table] = ids.length ? await countWhereIn(db, table, 'completion_id', ids) : 0;
  const hasPurgeTable = (await db.query("SELECT 1 FROM information_schema.tables WHERE table_schema = DATABASE() AND table_name = 'purged_institute_certificates'"))[0].length > 0;
  // A course that is a «completion» prerequisite of another reads these rows (lib/learningPrerequisites.js): a client whose old certificate goes is then asked to finish it again.
  const courseIds = [...new Set(doomed.map(row => row.course_id))];
  let prerequisiteHits = 0;
  if (courseIds.length) {
    const [prereq] = await db.query(
      `SELECT DISTINCT prerequisite_course_id AS id FROM learning_prerequisites WHERE requirement_type <> 'entitlement' AND prerequisite_course_id IN (?)`, [courseIds]).catch(() => [[]]);
    const gate = new Set(prereq.map(row => row.id));
    prerequisiteHits = doomed.filter(row => gate.has(row.course_id)).length;
  }
  return {
    cutoffUtc: CUTOFF_UTC, doomed, kept: Number(kept.n), tables, dependents, hasPurgeTable, prerequisiteHits,
    summary: {
      total: doomed.length,
      clients: new Set(doomed.map(row => `${row.tenant_id}|${row.subscriber_id}`)).size,
      byYear: tally(doomed, row => cairoYear(row.completed_at)),
      byBranch: tally(doomed, row => row.branch),
      byKind: tally(doomed, row => (Number(row.is_track) ? 'track' : 'course')),
      byState: tally(doomed, row => (Number(row.soft_deleted) ? 'soft-deleted' : row.status)),
      byTenant: tally(doomed, row => row.tenant_id),
      codes: new Set(doomed.map(row => row.certificate_code)).size,
      downloadedByClient: doomed.filter(row => Number(row.downloaded)).length,
      printedAtInstitute: doomed.filter(row => Number(row.printed)).length,
    },
  };
}

function printInventory(found, log) {
  const s = found.summary;
  log(`institute certificates (course_completions) dated before ${KEEP_FROM_DAY} Cairo (completed_at < ${found.cutoffUtc} UTC)`);
  log(`  to delete: ${s.total} certificate(s) of ${s.clients} client(s), ${s.codes} verification code(s); kept (from ${KEEP_FROM_DAY}): ${found.kept}`);
  log(`  by year:   ${JSON.stringify(s.byYear)}`);
  log(`  by branch: ${JSON.stringify(s.byBranch)}`);
  log(`  by kind:   ${JSON.stringify(s.byKind)}`);
  log(`  by state:  ${JSON.stringify(s.byState)}`);
  log(`  by tenant: ${JSON.stringify(s.byTenant)}`);
  log(`  the client had downloaded: ${s.downloadedByClient}; printed at the institute: ${s.printedAtInstitute}`);
  log('  depends on them:');
  for (const table of found.tables) log(`    ${table}: ${found.dependents[table]} row(s)${table === 'certificate_lifecycle_events' ? ' — deleted with the certificate' : table === 'dokki_certificate_request_items' ? ' — completion_id set to NULL, the request stays' : ' — UNKNOWN: the run refuses'}`);
  log('    files: none — a certificate has no stored file, its page is drawn when asked for');
  log(`    verification: each deleted code answers 404 «الشهادة غير موجودة» on /api/certificates/verify/:code`);
  if (found.prerequisiteHits) log(`  NOTE: ${found.prerequisiteHits} of them are of a course another course requires as finished (learning_prerequisites) — those clients would be asked to finish it again`);
  log('  untouched: clients, payments, enrolments, Dokki requests, additional/external certificates (certificate_requests)');
  if (!found.hasPurgeTable) log('  migration 450 (purged_institute_certificates) is NOT applied here — --apply refuses until it is (else the hourly sweep issues them again)');
}

/** Every real column of a table, dates read as text so a backup restores them exactly. */
async function selectList(db, table) {
  const [cols] = await db.query(
    'SELECT COLUMN_NAME AS name, DATA_TYPE AS type, EXTRA AS extra FROM information_schema.columns WHERE table_schema = DATABASE() AND table_name = ? ORDER BY ORDINAL_POSITION', [table]);
  return cols.filter(col => !/GENERATED/i.test(col.extra || ''))
    .map(col => (DATE_TYPES.has(col.type) ? `CAST(\`${col.name}\` AS CHAR) AS \`${col.name}\`` : `\`${col.name}\``)).join(', ');
}

async function rowsWhereIn(db, table, column, ids) {
  const select = await selectList(db, table);
  const out = [];
  for (const part of chunks(ids)) {
    const [rows] = await db.query(`SELECT ${select} FROM \`${table}\` WHERE \`${column}\` IN (?)`, [part]);
    out.push(...rows);
  }
  return out;
}

async function inTransaction(db, work) {
  const conn = await db.getConnection();
  try {
    await conn.beginTransaction();
    const result = await work(conn);
    await conn.commit();
    return result;
  } catch (error) {
    await conn.rollback().catch(() => {});
    throw error;
  } finally { conn.release(); }
}

async function apply(db, { found, file, batch, log }) {
  const { writeAuditEvent } = require('../lib/auditTrail');
  if (!found.hasPurgeTable) throw new Error('migration 450 (purged_institute_certificates) is not applied — nothing was deleted (the hourly sweep would issue them again)');
  const unknown = found.tables.filter(table => !KNOWN_DEPENDENTS.has(table) && found.dependents[table] > 0);
  if (unknown.length) throw new Error(`${unknown.join(', ')} hold rows pointing at these certificates — not handled here, nothing was deleted`);
  const ids = found.doomed.map(row => row.id);
  if (!ids.length) { log('\nnothing to delete.'); return { deleted: 0 }; }

  const backup = {
    tool: ACTOR, takenAt: new Date().toISOString(), cutoffUtc: CUTOFF_UTC,
    certificates: await rowsWhereIn(db, 'course_completions', 'id', ids),
    lifecycleEvents: found.tables.includes('certificate_lifecycle_events') ? await rowsWhereIn(db, 'certificate_lifecycle_events', 'completion_id', ids) : [],
    dokkiLinks: found.tables.includes('dokki_certificate_request_items')
      ? (await rowsWhereIn(db, 'dokki_certificate_request_items', 'completion_id', ids)).map(row => ({ id: row.id, tenant_id: row.tenant_id, completion_id: row.completion_id }))
      : [],
  };
  try {
    fs.writeFileSync(file, JSON.stringify(backup, null, 1), { flag: 'wx' });
    if (JSON.parse(fs.readFileSync(file, 'utf8')).certificates.length !== ids.length) throw new Error('the backup read back wrong');
  } catch (error) { throw new Error(`cannot write the backup ${file}: ${error.message} — nothing was deleted`); }
  log(`\nbackup: ${file} (${backup.certificates.length} certificate(s), ${backup.lifecycleEvents.length} lifecycle event(s), ${backup.dokkiLinks.length} Dokki link(s))`);

  // The audit chain first: a missing or refused audit secret stops the run before anything is deleted.
  const tenants = [...new Set(found.doomed.map(row => row.tenant_id))];
  for (const tenantId of tenants) {
    await writeAuditEvent({
      action: 'institute_certificate.purge_started', entityType: 'course_completion', severity: 'warning', req: { tenantId },
      metadata: { by: ACTOR, keepFrom: KEEP_FROM_DAY, cutoffUtc: CUTOFF_UTC, count: found.doomed.filter(row => row.tenant_id === tenantId).length, backup: path.basename(file) },
    });
  }

  let deleted = 0;
  for (const part of chunks(found.doomed, batch)) {
    const done = await inTransaction(db, async conn => {
      const [still] = await conn.query('SELECT id, tenant_id, subscriber_id, course_id, certificate_code, completed_at FROM course_completions WHERE id IN (?) AND completed_at < ? FOR UPDATE', [part.map(row => row.id), CUTOFF_UTC]);
      if (!still.length) return 0;
      const partIds = still.map(row => row.id);
      await conn.query(
        `INSERT IGNORE INTO purged_institute_certificates (tenant_id, subscriber_id, course_id, certificate_code, completed_at, purged_by) VALUES ${still.map(() => '(?,?,?,?,?,?)').join(',')}`,
        still.flatMap(row => [row.tenant_id, row.subscriber_id, row.course_id, row.certificate_code, row.completed_at, ACTOR]));
      if (found.tables.includes('dokki_certificate_request_items')) await conn.query('UPDATE dokki_certificate_request_items SET completion_id = NULL WHERE completion_id IN (?)', [partIds]);
      if (found.tables.includes('certificate_lifecycle_events')) await conn.query('DELETE FROM certificate_lifecycle_events WHERE completion_id IN (?)', [partIds]);
      const [gone] = await conn.query('DELETE FROM course_completions WHERE id IN (?) AND completed_at < ?', [partIds, CUTOFF_UTC]);
      const byTenant = tally(still, row => row.tenant_id);
      for (const [tenantId, count] of Object.entries(byTenant)) {
        const mine = still.filter(row => row.tenant_id === tenantId);
        await writeAuditEvent({
          action: 'institute_certificate.purged', entityType: 'course_completion', entityId: mine[0].id, severity: 'warning', db: conn, req: { tenantId },
          metadata: { by: ACTOR, count, keepFrom: KEEP_FROM_DAY, firstCode: mine[0].certificate_code, lastCode: mine[mine.length - 1].certificate_code, backup: path.basename(file) },
        });
      }
      return Number(gone.affectedRows) || 0;
    });
    deleted += done;
    log(`deleted ${deleted} of ${ids.length}`);
  }
  log(`\ndeleted ${deleted} certificate(s). To undo: --undo ${file} --apply`);
  return { deleted };
}

async function undo(db, { file, applyIt, log }) {
  const { writeAuditEvent } = require('../lib/auditTrail');
  const backup = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (backup.tool !== ACTOR || !Array.isArray(backup.certificates)) throw new Error('this is not a backup written by delete-institute-certificates-before-2026');
  let restored = 0;
  for (const row of backup.certificates) {
    const [[there]] = await db.query('SELECT id FROM course_completions WHERE id = ? OR certificate_code = ? OR (subscriber_id = ? AND course_id = ?) LIMIT 1', [row.id, row.certificate_code, row.subscriber_id, row.course_id]);
    if (there) { log(`left     ${row.certificate_code}: a certificate of that id, code or client and course is there`); continue; }
    if (!applyIt) { log(`would restore ${row.certificate_code}`); restored += 1; continue; }
    await inTransaction(db, async conn => {
      const names = Object.keys(row);
      await conn.query(`INSERT INTO course_completions (${names.map(name => `\`${name}\``).join(', ')}) VALUES (${names.map(() => '?').join(', ')})`, names.map(name => row[name]));
      for (const event of backup.lifecycleEvents.filter(item => item.completion_id === row.id)) {
        const keys = Object.keys(event);
        await conn.query(`INSERT IGNORE INTO certificate_lifecycle_events (${keys.map(name => `\`${name}\``).join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`, keys.map(name => event[name]));
      }
      for (const link of backup.dokkiLinks.filter(item => item.completion_id === row.id)) {
        await conn.query('UPDATE dokki_certificate_request_items SET completion_id = ? WHERE id = ? AND tenant_id = ? AND completion_id IS NULL', [row.id, link.id, link.tenant_id]);
      }
      await conn.query('DELETE FROM purged_institute_certificates WHERE tenant_id = ? AND subscriber_id = ? AND course_id = ?', [row.tenant_id, row.subscriber_id, row.course_id]);
      await writeAuditEvent({ action: 'institute_certificate.restored', entityType: 'course_completion', entityId: row.id, severity: 'warning', db: conn, req: { tenantId: row.tenant_id }, metadata: { by: ACTOR, code: row.certificate_code } });
    });
    restored += 1;
  }
  log(`\n${applyIt ? 'restored' : 'would restore'}: ${restored}${applyIt ? '' : '\n\ndry run -- nothing written. Run again with --apply.'}`);
  return { restored };
}

/** The whole run on a pool (the tests pass their own); returns what it found and did. */
async function run(db, argv, log = console.log) {
  const flag = name => argv.includes(name);
  const valueOf = name => { const at = argv.indexOf(name); return at >= 0 ? argv[at + 1] : null; };
  const undoFile = valueOf('--undo');
  if (flag('--undo') && !undoFile) throw new Error('--undo needs the backup file: --undo <backup.json>');
  if (undoFile) return undo(db, { file: path.resolve(undoFile), applyIt: flag('--apply'), log });
  const tenant = flag('--all-tenants') ? null : (valueOf('--tenant') || process.env.DEFAULT_TENANT_ID || 'tenant-default');
  const found = await inventory(db, tenant);
  printInventory(found, log);
  if (!flag('--apply')) { log('\ndry run -- nothing written. Run again with --apply.'); return { found }; }
  const batch = Math.min(Math.max(Number.parseInt(valueOf('--batch'), 10) || 500, 1), 5000);
  const file = path.resolve(valueOf('--backup') || `institute-certificates-before-2026-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  return { found, ...await apply(db, { found, file, batch, log }) };
}

async function main(argv) {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const { pool } = require('../lib/db');
  try { await run(pool, argv); } finally { await pool.end().catch(() => {}); }
}

module.exports = { CUTOFF_UTC, KEEP_FROM_DAY, cairoMidnightUtc, run };

if (require.main === module) {
  main(process.argv.slice(2)).catch(error => { console.error(error.message); process.exitCode = 1; });
}
