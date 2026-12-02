'use strict';

/**
 * «تحصيل جديد» was not an employee: it held the new online clients for the collection manager until he handed them out (the owner, 3 Dec 2026: «لو عاوز تمسحه
 * وتخلي طريقه تانيه نحفظ بيها العملاء وهو يعمل التوزيع بايده يكون افضل»). The other way is the setting HOLD_NEW_CLIENTS (lib/collectionDistribution.js): a new
 * online client waits with no officer, under «بدون مسئول تحصيل», and the manager hands them out by hand (the bulk bar, or «توزيع غير المُسندين»).
 *
 * This tool moves to it, owner-run, report first:
 *   - the collection setting «موظف التحصيل الجديد» becomes «يستنوا من غير مسئول»;
 *   - the clients the account holds for collection (and its open leads) are left with no collection officer, where the manager finds them;
 *   - the account is switched off. Its sales side is not touched: a lead keeps its seller.
 *
 *   node tools/new-clients-wait.cjs                     # the report: the account, the setting, what it holds. Writes nothing.
 *   node tools/new-clients-wait.cjs --apply             # do it; a JSON backup of every old value is written first
 *   node tools/new-clients-wait.cjs --undo <backup.json>
 *   --id <staff id>                                     # when the account is not named «تحصيل جديد»
 */

const fs = require('fs');
const path = require('path');
const { HOLD_NEW_CLIENTS } = require('../lib/collectionDistribution');

const NAME = 'تحصيل جديد';
const SETTING = 'collection_distribution';

const readSetting = async (db, tenantId) => {
  const [[row]] = await db.query('SELECT config_json FROM tenant_settings WHERE tenant_id=? AND section=? LIMIT 1', [tenantId, SETTING]);
  if (!row) return null;
  return typeof row.config_json === 'string' ? JSON.parse(row.config_json) : row.config_json;
};

/** { account, setting, clients, leads }. Writes nothing. */
async function planNewClientsWait(db, tenantId, { id = null } = {}) {
  const [accounts] = await db.query(
    `SELECT id, name, role, is_active FROM staff WHERE tenant_id=? AND deleted_at IS NULL AND ${id ? 'id=?' : 'name=?'}`, [tenantId, id || NAME]);
  if (accounts.length > 1) throw new Error(`${accounts.length} accounts are named «${NAME}»: name one with --id`);
  const account = accounts[0] || null;
  const setting = await readSetting(db, tenantId);
  if (!account) return { account: null, setting, clients: 0, leads: 0 };
  const [[held]] = await db.query(
    `SELECT (SELECT COUNT(*) FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND assigned_cs_id=?) AS clients,
            (SELECT COUNT(*) FROM leads WHERE tenant_id=? AND deleted_at IS NULL AND status<>'converted' AND assigned_cs_id=?) AS leads`,
    [tenantId, account.id, tenantId, account.id]);
  return { account, setting, clients: Number(held.clients) || 0, leads: Number(held.leads) || 0 };
}

/** Every value the apply step changes. Written by the caller BEFORE it runs. */
async function backupOf(db, tenantId, { account, setting }) {
  if (!account) return { setting, staff: null, subscribers: [], leads: [] };
  const [subscribers] = await db.query(
    'SELECT id, assigned_cs_id, assigned_cs_name, assigned_cs_at FROM subscribers WHERE tenant_id=? AND deleted_at IS NULL AND assigned_cs_id=?', [tenantId, account.id]);
  const [leads] = await db.query(
    "SELECT id, assigned_cs_id, assigned_cs_name FROM leads WHERE tenant_id=? AND deleted_at IS NULL AND status<>'converted' AND assigned_cs_id=?", [tenantId, account.id]);
  return { setting, staff: { id: account.id, is_active: account.is_active }, subscribers, leads };
}

async function applyNewClientsWait(db, tenantId, { account, setting }) {
  const { setTenantSetting } = require('../lib/tenantSettings');
  await setTenantSetting(SETTING, { members: [], sheets: [], ...(setting || {}), newClientOfficerId: HOLD_NEW_CLIENTS }, { tenantId, db });
  if (!account) return { subscribers: 0, leads: 0, staff: 0 };
  const [subscribers] = await db.query(
    'UPDATE subscribers SET assigned_cs_id=NULL, assigned_cs_name=NULL, assigned_cs_at=NULL WHERE tenant_id=? AND deleted_at IS NULL AND assigned_cs_id=?', [tenantId, account.id]);
  const [leads] = await db.query(
    "UPDATE leads SET assigned_cs_id=NULL, assigned_cs_name=NULL WHERE tenant_id=? AND deleted_at IS NULL AND status<>'converted' AND assigned_cs_id=?", [tenantId, account.id]);
  const [staff] = await db.query('UPDATE staff SET is_active=0 WHERE tenant_id=? AND id=?', [tenantId, account.id]);
  return { subscribers: subscribers.affectedRows, leads: leads.affectedRows, staff: staff.affectedRows };
}

async function undoNewClientsWait(db, tenantId, backup) {
  const { setTenantSetting } = require('../lib/tenantSettings');
  if (backup.setting) await setTenantSetting(SETTING, backup.setting, { tenantId, db });
  else await db.query('DELETE FROM tenant_settings WHERE tenant_id=? AND section=?', [tenantId, SETTING]);
  if (backup.staff) await db.query('UPDATE staff SET is_active=? WHERE tenant_id=? AND id=?', [backup.staff.is_active, tenantId, backup.staff.id]);
  for (const row of backup.subscribers) {
    await db.query('UPDATE subscribers SET assigned_cs_id=?, assigned_cs_name=?, assigned_cs_at=? WHERE tenant_id=? AND id=?',
      [row.assigned_cs_id, row.assigned_cs_name, row.assigned_cs_at ? new Date(row.assigned_cs_at) : null, tenantId, row.id]);
  }
  for (const row of backup.leads) {
    await db.query('UPDATE leads SET assigned_cs_id=?, assigned_cs_name=? WHERE tenant_id=? AND id=?', [row.assigned_cs_id, row.assigned_cs_name, tenantId, row.id]);
  }
}

module.exports = { planNewClientsWait, backupOf, applyNewClientsWait, undoNewClientsWait, NAME };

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
        await undoNewClientsWait(db, TENANT, JSON.parse(fs.readFileSync(arg('--undo'), 'utf8')));
        console.log('put back.');
        return;
      }
      const plan = await planNewClientsWait(db, TENANT, { id: arg('--id') });
      console.log(plan.account
        ? `account: ${plan.account.name} (${plan.account.id}), role ${plan.account.role}, active ${Number(plan.account.is_active) === 1 ? 'yes' : 'no'}`
        : `no account named «${NAME}» — only the setting changes`);
      console.log(`new-client setting now: ${JSON.stringify(plan.setting?.newClientOfficerId ?? '')}`);
      console.log(`collection clients it holds: ${plan.clients}   open leads: ${plan.leads}`);
      if (!process.argv.includes('--apply')) { console.log('\nreport only, nothing was written. Add --apply to do it.'); return; }
      const backup = await backupOf(db, TENANT, plan);
      const file = path.join(process.cwd(), `new-clients-wait-backup-${Date.now()}.json`);
      fs.writeFileSync(file, JSON.stringify(backup));
      await db.beginTransaction();
      try {
        const done = await applyNewClientsWait(db, TENANT, plan);
        await db.commit();
        console.log(`done: ${JSON.stringify(done)}. backup: ${file}   (undo: node tools/new-clients-wait.cjs --undo ${file})`);
      } catch (error) { await db.rollback(); throw error; }
    } finally {
      await db.end();
    }
  })().catch(error => { console.error(error.message); process.exit(1); });
}
