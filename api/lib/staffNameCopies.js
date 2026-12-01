'use strict';

/**
 * An employee's name is the staff row's. The leads and the clients carry a copy of their owner's for the screens and exports that read no join; a rename moved none of them, so
 * the owner's filter split one person in two (1 Dec 2026). Every route that renames an employee calls this in its own transaction. Returns the rows changed.
 */
const COPIES = [['leads', 'assigned_sales'], ['leads', 'assigned_cs'], ['subscribers', 'assigned_sales'], ['subscribers', 'assigned_cs']];
// The rest of what names an employee: [table, the employee's id, the name]. A payment's is read from the staff row (lib/paymentExecutor.js).
const OTHERS = [['tasks', 'assigned_to', 'assigned_name'], ['support_tickets', 'assigned_to', 'assigned_to_name'], ['inbox_conversations', 'assigned_to_staff_id', 'assigned_to_staff_name'],
  ['daqqi_rounds', 'reception_id', 'reception_name'], ['orders', 'staff_id', 'staff_name']];
// A lecturer's name is shown as it was written for the public («د. …»): it follows only where it is still the employee's old name.
const SHOWN = [['daqqi_rounds', 'instructor_id', 'instructor_name'], ['courses', 'instructor_id', 'instructor'], ['live_streams', 'instructor_id', 'instructor_name']];

async function syncStaffName(db, { tenantId, staffId, name, before = null }) {
  if (!staffId || !String(name || '').trim()) return 0;
  let changed = 0;
  for (const [table, owner] of COPIES) {
    const [done] = await db.query(`UPDATE ${table} SET ${owner}_name=?, updated_at=updated_at WHERE tenant_id=? AND ${owner}_id=? AND NOT (${owner}_name <=> ?)`, [name, tenantId, staffId, name]);
    changed += Number(done?.affectedRows) || 0;
  }
  for (const [table, idColumn, nameColumn] of OTHERS) {
    const [done] = await db.query(`UPDATE ${table} SET ${nameColumn}=? WHERE tenant_id=? AND ${idColumn}=? AND ${nameColumn} IS NOT NULL AND ${nameColumn}<>?`, [name, tenantId, staffId, name]);
    changed += Number(done?.affectedRows) || 0;
  }
  if (before && before !== name) for (const [table, idColumn, nameColumn] of SHOWN) {
    await db.query(`UPDATE ${table} SET ${nameColumn}=? WHERE tenant_id=? AND ${idColumn}=? AND ${nameColumn}=?`, [name, tenantId, staffId, before]);
  }
  return changed;
}

module.exports = { COPIES, OTHERS, syncStaffName };
