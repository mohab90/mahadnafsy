'use strict';
/**
 * Dynamic branches reader (Scalability #6). Reads the existing `branches` table
 * (branch_key, label, branch_type, timezone, currency, is_active), cached,
 * falling back to the static constant list if the table is empty/unreachable —
 * so the app works regardless. New branches are added as data, not code.
 */
const { pool, cached } = require('./db');
const { BRANCHES, BRANCH_LABELS_AR } = require('../constants/branches');
const { DEFAULT_TENANT } = require('../middleware/tenantContext');

// Returns [{ branch_key, label, branch_type, timezone, currency }], cached 5 min.
//
// internal_only branches are excluded. The column existed and was set — the
// institute's administrative office in Tanta is flagged with it — but nothing
// read it, so an internal back-office location was offered to customers
// choosing where to attend. This is the customer-facing list; the admin
// management view (GET /api/admin/branches) deliberately shows everything.
async function listBranches(tenantId = DEFAULT_TENANT) {
  try {
    return await cached(`branches:${tenantId}`, 5 * 60 * 1000, async () => {
      const [rows] = await pool.query(
        `SELECT branch_key, label, branch_type, timezone, currency
         FROM branches WHERE tenant_id=? AND is_active=1 AND internal_only=0 ORDER BY label`,
        [tenantId]
      );
      if (!rows.length) throw new Error('empty');
      // A branch the owner stopped stays off the list even when its row is switched on (lib/enabledBranches.js, 6 Dec 2026 U8).
      const { isStoppedBranch } = require('./enabledBranches');
      return rows.filter(row => !isStoppedBranch(row.branch_key));
    });
  } catch {
    // No branches configured: the built-in list, without Tagamoa — it stays
    // hidden until it is added and turned on in الإعدادات ← الفروع.
    return BRANCHES.filter((k) => k !== 'TAGAMOA').map((k) => ({
      branch_key: k, label: BRANCH_LABELS_AR[k],
      branch_type: k.startsWith('ONLINE') ? 'online' : 'physical',
      timezone: 'Africa/Cairo', currency: 'EGP',
    }));
  }
}

module.exports = { listBranches };
