'use strict';
const logger = require('../../lib/logger');
const { isStoppedBranch } = require('../../lib/enabledBranches');
const { isIP } = require('node:net');
const bcrypt   = require('../../lib/passwordHash');
const { uuidv4 } = require('../../lib/id');
const { pool } = require('../../lib/db');
const { mailer, sendEmail } = require('../../lib/email');
const { sendWhatsApp } = require('../../lib/whatsapp');
const {
  requireAuth, requireAdmin, requireSuperAdmin, requireAdminOrStaff,
  requirePermission, invalidateIdentity,
} = require('../../middleware/auth');
const { privilegedAccountRefusal } = require('../../lib/privilegedAccountGuard');
const { hasPermission, PERMISSIONS, ROLES } = require('../../constants/permissions');
const express = require('express');
const router = express.Router();
const { logLogin, sendDailyReport, scheduleDailyReport, pushAdminNotif, runFollowUpReminders, scheduleFollowUpReminders, runPaymentDueReminders, schedulePaymentReminders, getSysConfig, setSysConfig, SYS_DEFAULTS, KV_ALLOWED_KEYS } = require('./_shared');
const { isPlainJsonObject, preserveStoredSecrets, redactSecrets, stripSavedHints } = require('../../lib/configSecrets');
const { getTenantSetting, setTenantSetting } = require('../../lib/tenantSettings');
const { getMfaPolicy, saveMfaPolicy } = require('../../lib/mfaPolicy');
const { invalidateIpWhitelist } = require('../../middleware/ipWhitelist');
const { writeAuditEvent } = require('../../lib/auditTrail');
const { handBackWork } = require('../../lib/followUpPool');
const { DEFAULT_NAME_PATTERN, isDeleteManager, resolveDeleteRights, saveDeleteRights } = require('../../lib/deleteRights');

function validateConfigSection(section, value) {
  if (!Object.prototype.hasOwnProperty.call(SYS_DEFAULTS, section)) return `Unknown section: ${section}`;
  const defaultValue = SYS_DEFAULTS[section];
  if (Array.isArray(defaultValue)) {
    if (!Array.isArray(value)) return `${section} must be an array`;
    if (value.length > 1000) return `${section} exceeds the maximum allowed rows`;
    return null;
  }
  if (isPlainJsonObject(defaultValue)) {
    if (!isPlainJsonObject(value)) return `${section} must be an object`;
    if (JSON.stringify(value).length > 200000) return `${section} payload is too large`;
  }
  return null;
}

function sectionMeta(section) {
  const value = SYS_DEFAULTS[section];
  return {
    section,
    kind: Array.isArray(value) ? 'array' : typeof value,
    defaultRows: Array.isArray(value) ? value.length : undefined,
    keys: isPlainJsonObject(value) ? Object.keys(value) : undefined,
  };
}

function normalizeRequestIp(value) {
  return String(value || '').split(',')[0].trim().replace(/^::ffff:/, '');
}

function isValidIpOrCidr(value) {
  const [address, prefix, extra] = String(value || '').trim().split('/');
  if (extra !== undefined || isIP(address) !== 4) return false;
  if (prefix === undefined) return true;
  return /^\d{1,2}$/.test(prefix) && Number(prefix) >= 0 && Number(prefix) <= 32;
}

async function publishConfigEvent(req, section) {
  try {
    const { publishRealtimeEvent } = require('../../lib/realtime');
    await publishRealtimeEvent('system-config:updated', {
      section,
      actor: req.user?.email || req.user?.uid || 'admin',
      at: new Date().toISOString(),
    }, { room: `staff:${req.tenantId}` });
  } catch (_) {}
}

router.get('/api/admin/sys-config', requireAuth, requireAdminOrStaff, requirePermission('manage_settings'), async (req, res) => {
  try {
    const section = req.query.section;
    if (section) {
      const saved = await getSysConfig(section, req.tenantId);
      // hints: which secrets are saved (the screens say «محفوظ (••••1234)» instead of looking empty); the webhook verify token is read back
      // because it is pasted into the provider's form, not typed here.
      return res.json(redactSecrets(saved ?? SYS_DEFAULTS[section] ?? null, { hints: true, keepVerifyTokens: true }));
    }
    // Return all sections
    const keys = Object.keys(SYS_DEFAULTS);
    const vals = await Promise.all(keys.map(k => getSysConfig(k, req.tenantId)));
    const result = {};
    keys.forEach((k, i) => { result[k] = vals[i] ?? SYS_DEFAULTS[k]; });
    res.json(redactSecrets(result, { hints: true, keepVerifyTokens: true }));
  } catch (e) { res.status(500).json({ error: 'Internal server error' }); }
});

router.get('/api/admin/sys-config/meta', requireAuth, requireAdminOrStaff, requirePermission('manage_settings'), async (_req, res) => {
  try {
    res.json({
      sections: Object.keys(SYS_DEFAULTS).map(sectionMeta),
      publicSections: ['branches', 'currencies', 'countries', 'payment_methods', 'session_types', 'general'],
    });
  } catch (e) { res.status(500).json({ error: 'Internal server error' }); }
});

// PUT /api/admin/sys-config/:section — save a section
router.put('/api/admin/sys-config/:section', requireAuth, requireAdminOrStaff, requirePermission('edit_system_config'), async (req, res) => {
  try {
    const { section } = req.params;
    // A screen sends back what it was shown, `__savedSecrets` included: not data, and not to be validated or stored.
    const body = stripSavedHints(req.body);
    const validationError = validateConfigSection(section, body);
    if (validationError) return res.status(400).json({ error: validationError });
    const stored = await getSysConfig(section, req.tenantId);
    const safeValue = preserveStoredSecrets(stored, body);
    await setSysConfig(section, safeValue, req.tenantId, req.user?.uid || req.user?.email);
    await publishConfigEvent(req, section);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Internal server error' }); }
});

// POST /api/admin/sys-config/:section/reset — reset section to defaults
router.post('/api/admin/sys-config/:section/reset', requireAuth, requireAdminOrStaff, requirePermission('edit_system_config'), async (req, res) => {
  try {
    const { section } = req.params;
    if (!SYS_DEFAULTS[section]) return res.status(400).json({ error: 'Unknown section' });
    await setSysConfig(section, SYS_DEFAULTS[section], req.tenantId, req.user?.uid || req.user?.email);
    await publishConfigEvent(req, section);
    res.json({ ok: true, data: SYS_DEFAULTS[section] });
  } catch (e) { res.status(500).json({ error: 'Internal server error' }); }
});

// GET /api/admin/sys-config/public — for client-side use (branches, currencies, etc.)
router.get('/api/admin/sys-config/public', async (req, res) => {
  try {
    const sections = ['branches', 'currencies', 'countries', 'payment_methods', 'session_types', 'general'];
    const values = await Promise.all(sections.map(k => getSysConfig(k, req.tenantId)));
    const result = {};
    sections.forEach((k, i) => { result[k] = values[i] ?? SYS_DEFAULTS[k]; });
    // A stopped branch is never offered as working, whatever the saved list says (26 Nov 2026: «التجمع واقف»).
    if (Array.isArray(result.branches)) result.branches = result.branches.map(branch => (isStoppedBranch(branch?.key) ? { ...branch, is_active: false } : branch));
    res.set('Cache-Control', 'public, max-age=60, stale-while-revalidate=300');
    res.json(result);
  } catch (e) { res.status(500).json({ error: 'Internal server error' }); }
});

// ═══════════════════════════════════════════════════════════════════════════
// ── FEATURE: Staff Account Password Management ────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════

// GET /api/admin/staff — list all staff. This list is loaded broadly across the admin
// app just for name lookups (assignee dropdowns etc.), so it stays open to any staff —
// but commission/salary/target fields are only included for roles with view_staff (this
// route had zero permission check at all, so e.g. a TRAINER could read every SALES rep's
// commission rate).
// POST /api/admin/staff/:id/set-password — admin sets password for staff member
router.post('/api/admin/staff/:id/set-password', requireAuth, requireSuperAdmin, async (req, res) => {
  try {
    const { password } = req.body;
    if (!password || password.length < 8) return res.status(400).json({ error: 'كلمة المرور يجب أن تكون 8 أحرف على الأقل' });
    const hash = await bcrypt.hash(password, 12);

    // Check if staff already has a login in users table
    const [[staff]] = await pool.query('SELECT id, email, name, role FROM staff WHERE id=? AND tenant_id=? LIMIT 1', [req.params.id, req.tenantId]);
    if (!staff) return res.status(404).json({ error: 'Staff not found' });
    const refusal = privilegedAccountRefusal(req, staff);
    if (refusal) return res.status(refusal.status).json(refusal.body);

    // Upsert into users table (staff use email as username)
    await pool.query(
      `INSERT INTO users (id, tenant_id, email, password_hash, role, name) VALUES (UUID(),?,?,?,'staff',?)
       ON DUPLICATE KEY UPDATE
         password_hash=VALUES(password_hash),
         session_version=session_version+1`,
      [req.tenantId, staff.email, hash, staff.name || staff.email]
    );
    invalidateIdentity(req.tenantId, '', staff.email);
    res.json({ ok: true, message: 'تم تعيين كلمة المرور بنجاح' });
  } catch (e) { res.status(500).json({ error: 'Internal server error' }); }
});

// POST /api/admin/staff/:id/toggle-active — enable/disable staff login
router.post('/api/admin/staff/:id/toggle-active', requireAuth, requireSuperAdmin, async (req, res) => {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    // Locked while read: two clicks would otherwise both act on the same value.
    const [[staff]] = await conn.query('SELECT id, name, role, branch_id, is_active, email FROM staff WHERE id=? AND tenant_id=? LIMIT 1 FOR UPDATE', [req.params.id, req.tenantId]);
    if (!staff) {
      await conn.rollback();
      return res.status(404).json({ error: 'Not found' });
    }
    const refusal = privilegedAccountRefusal(req, staff);
    if (refusal) {
      await conn.rollback();
      return res.status(refusal.status).json(refusal.body);
    }
    const newActive = staff.is_active ? 0 : 1;
    await conn.query('UPDATE staff SET is_active=? WHERE id=? AND tenant_id=?', [newActive, req.params.id, req.tenantId]);
    // This is the write that actually revokes access. It used to be able to
    // fail on its own, leaving someone inactive in the directory and still
    // able to sign in.
    await conn.query(
      'UPDATE users SET is_active=?, session_version=session_version+1 WHERE tenant_id=? AND email=?',
      [newActive, req.tenantId, staff.email]
    );
    // A closed account hands its open work back in the same transaction (6 Dec 2026, the owner: «اي حساب سيلز بيتقفل بيروح الداتا بتاعته لتاب داتا متابعه»):
    // open leads and active clients go to «داتا متابعة» with the leaver's mark, open tasks to the colleagues of the role. Unassigning them bare used to drop
    // the leads in «محلي جديد», where nobody could tell they had been somebody's.
    const handedBack = newActive ? null
      : await handBackWork(conn, { tenantId: req.tenantId, staff, actor: req.staffRecord?.name || req.user?.email || 'الإدارة' });
    await conn.commit();
    invalidateIdentity(req.tenantId, '', staff.email);
    if (handedBack) logger.info(`[staff] deactivated ${staff.id} — ${handedBack.leads} leads, ${handedBack.clients} clients to the follow-up pool`);
    res.json({ ok: true, is_active: !!newActive, handedBack });
  } catch (e) {
    await conn.rollback().catch(() => {});
    res.status(500).json({ error: 'Internal server error' });
  } finally { conn.release(); }
});

// ═══════════════════════════════════════════════════════════════════════════
// ── FEATURE: IP Whitelist ──────────────────────────────────────────────────
// ═══════════════════════════════════════════════════════════════════════════


router.get('/api/admin/ip-whitelist', requireAuth, requireAdmin, async (req, res) => {
  try {
    const [rows] = await pool.query('SELECT id, ip, label, created_at FROM ip_whitelist WHERE tenant_id=? ORDER BY created_at DESC', [req.tenantId]);
    res.json({ whitelist: rows, currentIp: normalizeRequestIp(req.ip) });
  } catch (e) { res.status(500).json({ error: 'Internal server error' }); }
});

router.post('/api/admin/ip-whitelist', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { ip, label } = req.body;
    if (!ip) return res.status(400).json({ error: 'ip required' });
    if (!isValidIpOrCidr(ip)) {
      return res.status(400).json({ error: 'Invalid IP format' });
    }
    await pool.query(
      'INSERT INTO ip_whitelist (tenant_id, ip, label, added_by) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE label=VALUES(label)',
      [req.tenantId, ip.trim(), label || null, req.user?.uid || null]
    );
    const [[row]] = await pool.query('SELECT id, ip, label, created_at FROM ip_whitelist WHERE tenant_id=? AND ip=?', [req.tenantId, ip.trim()]);
    invalidateIpWhitelist(req.tenantId);
    res.json({ ok: true, entry: row });
  } catch (e) { res.status(500).json({ error: 'Internal server error' }); }
});

router.delete('/api/admin/ip-whitelist/:id', requireAuth, requireAdmin, async (req, res) => {
  try {
    const [r] = await pool.query('DELETE FROM ip_whitelist WHERE id=? AND tenant_id=?', [req.params.id, req.tenantId]);
    if (!r.affectedRows) return res.status(404).json({ error: 'Entry not found' });
    invalidateIpWhitelist(req.tenantId);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Internal server error' }); }
});

router.get(
  '/api/admin/security/mfa-policy',
  requireAuth, requireAdminOrStaff, requirePermission('view_security'),
  async (req, res) => {
    try {
      res.json(await getMfaPolicy(req.tenantId, { fresh: true }));
    } catch (error) {
      logger.error('[security/mfa-policy get]', error);
      res.status(500).json({ error: 'Failed to load MFA policy' });
    }
  }
);

router.put(
  '/api/admin/security/mfa-policy',
  requireAuth, requireAdminOrStaff, requirePermission('manage_security'),
  async (req, res) => {
    try {
      const roles = Array.isArray(req.body?.required_roles) ? req.body.required_roles : [];
      const permissions = Array.isArray(req.body?.required_permissions) ? req.body.required_permissions : [];
      const knownRoles = new Set(Object.values(ROLES));
      const knownPermissions = new Set(Object.values(PERMISSIONS));
      if (
        roles.length > 25 || permissions.length > 50
        || roles.some(role => !knownRoles.has(String(role).toLowerCase()))
        || permissions.some(permission => !knownPermissions.has(String(permission).toLowerCase()))
      ) {
        return res.status(400).json({ error: 'Invalid MFA policy roles or permissions' });
      }
      const policy = await saveMfaPolicy(req.tenantId, {
        enabled: req.body?.enabled === true,
        required_roles: roles,
        required_permissions: permissions,
      }, req.user?.uid || req.user?.email);
      await publishConfigEvent(req, 'security_mfa_policy');
      res.json({ ok: true, policy });
    } catch (error) {
      logger.error('[security/mfa-policy put]', error);
      res.status(500).json({ error: 'Failed to save MFA policy' });
    }
  }
);

// ── صلاحية الحذف ───────────────────────────────────────────────────────────
// «شيل من صلاحيات اي شخص غير المدير وليد وحازم ومهاب الحذف اي ما كان سواء
// نشوى او خلود حذف عميل او حذف موظف او حذف حتي شخص منضم» — the owner, 12 Oct
// 2026. The list of who may delete is the owner's alone to read and change:
// requireAdmin admits the admin and manager roles as well, and a manager who
// could tick their own box would make the list pointless.
async function requireDeleteRightsOwner(req, res, next) {
  try {
    if (await isDeleteManager(req)) return next();
    return res.status(403).json({ error: 'صلاحية الحذف يحددها صاحب المعهد أو الأدمن بس', code: 'OWNER_ONLY' });
  } catch (error) {
    logger.error('[delete-rights owner]', error.message);
    return res.status(503).json({ error: 'Owner check unavailable' });
  }
}

async function deleteRightsView(tenantId, rights) {
  const [staff] = await pool.query(
    `SELECT id, name, role FROM staff
      WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL
      ORDER BY name`,
    [tenantId]
  );
  const allowed = new Set(rights.staffIds);
  return {
    saved: rights.saved,
    staffIds: [...rights.staffIds],
    defaultPattern: DEFAULT_NAME_PATTERN.source,
    staff: staff.map(row => ({
      id: row.id, name: row.name, role: String(row.role || '').toLowerCase(), allowed: allowed.has(String(row.id)),
    })),
  };
}

router.get('/api/admin/delete-rights', requireAuth, requireAdmin, requireDeleteRightsOwner, async (req, res) => {
  try {
    res.json(await deleteRightsView(req.tenantId, await resolveDeleteRights(req.tenantId, { fresh: true })));
  } catch (error) {
    logger.error('[delete-rights get]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

router.put('/api/admin/delete-rights', requireAuth, requireAdmin, requireDeleteRightsOwner, async (req, res) => {
  try {
    const wanted = Array.isArray(req.body?.staffIds) ? req.body.staffIds.map(id => String(id || '').trim()).filter(Boolean) : null;
    if (!wanted || wanted.length > 200) return res.status(400).json({ error: 'staffIds لازم تكون قائمة' });
    // Only active staff of this institute: an id from elsewhere, or a typo,
    // would sit in the list doing nothing and read as a grant later.
    const [rows] = wanted.length
      ? await pool.query(
        `SELECT id FROM staff WHERE tenant_id=? AND is_active=1 AND deleted_at IS NULL AND id IN (${wanted.map(() => '?').join(',')})`,
        [req.tenantId, ...wanted]
      )
      : [[]];
    const known = new Set(rows.map(row => String(row.id)));
    const unknown = wanted.filter(id => !known.has(id));
    if (unknown.length) return res.status(400).json({ error: 'في موظفين مش موجودين أو مش نشطين', code: 'UNKNOWN_STAFF', unknown });
    const before = await resolveDeleteRights(req.tenantId, { fresh: true });
    const after = await saveDeleteRights(req.tenantId, [...known], { actorId: req.user?.uid || req.user?.email || null });
    await writeAuditEvent({
      action: 'delete_rights_changed',
      entityType: 'tenant_setting',
      entityId: 'delete_rights',
      severity: 'critical',
      metadata: {
        before: { saved: before.saved, staffIds: before.staffIds, names: before.names },
        after: { staffIds: after.staffIds, names: after.names },
      },
      req,
    });
    await publishConfigEvent(req, 'delete_rights');
    res.json({ ok: true, ...await deleteRightsView(req.tenantId, after) });
  } catch (error) {
    logger.error('[delete-rights put]', error.message);
    res.status(500).json({ error: 'Internal server error' });
  }
});

// ═══════════════════════════════════════════════════════════════════════════
// ── FEATURE: Generic Key-Value Store (for frontend tabs persistence) ───────
// ═══════════════════════════════════════════════════════════════════════════
// Allowed keys (whitelist to prevent abuse)

router.get('/api/admin/kv/:key', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { key } = req.params;
    if (!KV_ALLOWED_KEYS.includes(key)) return res.status(400).json({ error: 'Unknown key' });
    const data = await getTenantSetting(`kv_${key}`, { tenantId: req.tenantId, fallback: null });
    res.json({ ok: true, key, data });
  } catch (e) { res.status(500).json({ error: 'Internal server error' }); }
});

// PUT /api/admin/kv/:key
router.put('/api/admin/kv/:key', requireAuth, requireAdmin, async (req, res) => {
  try {
    const { key } = req.params;
    if (!KV_ALLOWED_KEYS.includes(key)) return res.status(400).json({ error: 'Unknown key' });
    const value = req.body;
    await setTenantSetting(`kv_${key}`, value, { tenantId: req.tenantId, actorId: req.user?.uid || req.user?.email });
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Internal server error' }); }
});

module.exports = router;
