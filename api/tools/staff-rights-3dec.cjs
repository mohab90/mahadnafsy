'use strict';

/**
 * The owner's answers of 3 Dec 2026 on the permissions review (routes/permissions-review.js). Owner-run, report first:
 *
 *   - «في محاسب حساب fatma afara هيا المحاسب اديها صلاحيات اكتر للحسابات»: her account becomes the accountant's job (so the accounting tickets reach her,
 *     lib/ticketRouting.js) and is switched on, and her grid holds the accountant's rights plus «تأكيد التحويلات». Nothing she holds already is taken away.
 *   - «اه شيلها لكن صلاحيات حازم سيبها»: the HR and marketing accounts lose every right the review shows (export, money, refunds, archive), whether ticked by
 *     hand or brought by the job — the HR job brought «تسجيل دفعات», which no HR screen uses. HR keeps «شئون الموظفين»: that is the job. An account whose name
 *     has «حازم» or «hazem» is left as it is.
 *
 *   node tools/staff-rights-3dec.cjs                      # the report: who, and what changes. Writes nothing.
 *   node tools/staff-rights-3dec.cjs --apply              # do it; a JSON backup of every old value is written first
 *   node tools/staff-rights-3dec.cjs --undo <backup.json>
 *   --accountant <staff id>                               # when her account is not found by name
 */

const fs = require('fs');
const path = require('path');
const { resolvePermissions, getEffectiveRoleDefaults } = require('../constants/permissions');
const { reviewRow } = require('../lib/permissionsReview');

const ACCOUNTANT_EXTRA = ['confirm_transfers'];
// The jobs trimmed, and the reviewed rights each keeps.
const TRIM_ROLES = { hr: ['manage_hr'], marketing_manager: [] };
const KEEP = /حازم|hazem/i;
const isFatmaAfara = name => /fatma|فاطم/i.test(name) && /afara|عفار/i.test(name);

const gridOf = person => {
  const held = resolvePermissions(person);
  return Array.isArray(held) ? held : [];
};

/** { accountant: { id, name, role, is_active, add: [], grid }|null, accountants: n, trims: [{ id, name, role, remove: [], grid }], kept: [names] }. Pure on the rows. */
function planStaffRights(staff, { accountantId = null } = {}) {
  const found = accountantId ? staff.filter(person => person.id === accountantId) : staff.filter(person => isFatmaAfara(String(person.name || '')));
  let accountant = null;
  if (found.length === 1) {
    const person = found[0];
    const before = gridOf(person);
    const grid = [...new Set([...before, ...(getEffectiveRoleDefaults('accountant') || []), ...ACCOUNTANT_EXTRA])];
    accountant = {
      id: person.id, name: person.name, role: person.role, is_active: Number(person.is_active), add: grid.filter(key => !before.includes(key)), grid,
    };
  }
  const trims = [];
  const kept = [];
  for (const person of staff) {
    const role = String(person.role || '').toLowerCase();
    if (Number(person.is_active) !== 1 || !TRIM_ROLES[role]) continue;
    if (KEEP.test(String(person.name || ''))) { kept.push(person.name); continue; }
    const remove = reviewRow(person, getEffectiveRoleDefaults(role)).held.filter(key => !TRIM_ROLES[role].includes(key));
    if (!remove.length) continue;
    trims.push({ id: person.id, name: person.name, role: person.role, remove, grid: gridOf(person).filter(key => !remove.includes(key)) });
  }
  return { accountant, accountants: found.length, trims, kept };
}

async function loadStaff(db, tenantId) {
  const [staff] = await db.query(
    'SELECT id, tenant_id, name, role, is_active, permissions_json, data_scope, branch_id FROM staff WHERE tenant_id=? AND is_test=0 AND deleted_at IS NULL', [tenantId]);
  return staff;
}

async function backupOf(db, tenantId, plan) {
  const ids = [plan.accountant?.id, ...plan.trims.map(row => row.id)].filter(Boolean);
  if (!ids.length) return { staff: [] };
  const [staff] = await db.query('SELECT id, role, is_active, permissions_json FROM staff WHERE tenant_id=? AND id IN (?)', [tenantId, ids]);
  return { staff: staff.map(row => ({ ...row, permissions_json: row.permissions_json == null ? null : (typeof row.permissions_json === 'string' ? row.permissions_json : JSON.stringify(row.permissions_json)) })) };
}

async function applyStaffRights(db, tenantId, plan) {
  let changed = 0;
  if (plan.accountant) {
    const [res] = await db.query("UPDATE staff SET role='accountant', is_active=1, permissions_json=? WHERE tenant_id=? AND id=?",
      [JSON.stringify(plan.accountant.grid), tenantId, plan.accountant.id]);
    changed += res.affectedRows;
  }
  for (const row of plan.trims) {
    const [res] = await db.query('UPDATE staff SET permissions_json=? WHERE tenant_id=? AND id=?', [JSON.stringify(row.grid), tenantId, row.id]);
    changed += res.affectedRows;
  }
  return { staff: changed };
}

async function undoStaffRights(db, tenantId, backup) {
  for (const row of backup.staff) {
    await db.query('UPDATE staff SET role=?, is_active=?, permissions_json=? WHERE tenant_id=? AND id=?', [row.role, row.is_active, row.permissions_json, tenantId, row.id]);
  }
}

module.exports = { planStaffRights, loadStaff, backupOf, applyStaffRights, undoStaffRights, ACCOUNTANT_EXTRA };

if (require.main === module) {
  require('dotenv').config({ path: path.join(__dirname, '..', '.env') });
  const mysql = require('mysql2/promise');
  const TENANT = process.env.DEFAULT_TENANT_ID || 'tenant-default';
  const arg = name => { const i = process.argv.indexOf(name); return i > -1 ? process.argv[i + 1] : null; };
  (async () => {
    const db = await mysql.createConnection({
      host: process.env.DB_HOST, port: Number(process.env.DB_PORT || 3306), user: process.env.DB_USER,
      password: process.env.DB_PASSWORD, database: process.env.DB_NAME,
    });
    try {
      if (arg('--undo')) {
        await undoStaffRights(db, TENANT, JSON.parse(fs.readFileSync(arg('--undo'), 'utf8')));
        console.log('put back.');
        return;
      }
      const plan = planStaffRights(await loadStaff(db, TENANT), { accountantId: arg('--accountant') });
      if (plan.accountant) {
        console.log(`accountant: ${plan.accountant.name} (${plan.accountant.id}) role ${plan.accountant.role} -> accountant, active ${plan.accountant.is_active ? 'yes' : 'no'} -> yes`);
        console.log(`  rights added: ${plan.accountant.add.join(', ') || '(none)'}`);
      } else {
        console.log(`accountant: ${plan.accountants} accounts matched «fatma afara» — name hers with --accountant <staff id>`);
      }
      for (const row of plan.trims) console.log(`trim: ${row.name} (${row.id}) role ${row.role}  removed: ${row.remove.join(', ')}`);
      if (plan.kept.length) console.log(`left as they are: ${plan.kept.join(', ')}`);
      if (!process.argv.includes('--apply')) { console.log('\nreport only, nothing was written. Add --apply to do it.'); return; }
      const backup = await backupOf(db, TENANT, plan);
      const file = path.join(process.cwd(), `staff-rights-backup-${Date.now()}.json`);
      fs.writeFileSync(file, JSON.stringify(backup));
      await db.beginTransaction();
      try {
        const done = await applyStaffRights(db, TENANT, plan);
        await db.commit();
        console.log(`done: ${JSON.stringify(done)}. backup: ${file}   (undo: node tools/staff-rights-3dec.cjs --undo ${file})`);
      } catch (error) { await db.rollback(); throw error; }
    } finally {
      await db.end();
    }
  })().catch(error => { console.error(error.message); process.exit(1); });
}
