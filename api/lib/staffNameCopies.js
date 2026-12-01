'use strict';

/**
 * An employee's name is the staff row's. The leads and the clients carry a copy of their owner's for the screens and exports that read no join; a rename moved none of them, so
 * the owner's filter split one person in two (1 Dec 2026). Every route that renames an employee calls this in its own transaction. Returns the rows changed.
 */
const COPIES = [['leads', 'assigned_sales'], ['leads', 'assigned_cs'], ['subscribers', 'assigned_sales'], ['subscribers', 'assigned_cs']];

async function syncStaffName(db, { tenantId, staffId, name }) {
  if (!staffId || !String(name || '').trim()) return 0;
  let changed = 0;
  for (const [table, owner] of COPIES) {
    const [done] = await db.query(`UPDATE ${table} SET ${owner}_name=?, updated_at=updated_at WHERE tenant_id=? AND ${owner}_id=? AND NOT (${owner}_name <=> ?)`, [name, tenantId, staffId, name]);
    changed += Number(done?.affectedRows) || 0;
  }
  return changed;
}

module.exports = { COPIES, syncStaffName };
