'use strict';
/**
 * Who may write a client's certificate data — the English name, the national id, the course dates (24 Nov 2026: «التحصيل أو السيلز لما يعدّل بيانات العميل
 * ويضيف الاسم بالإنجليزي بيطلع error ومبيتحفظش»). The certificates desk and the accounts (manage_certificates / manage_financial) as before, and the sales and
 * collection reps on the clients whose file they open: theirs (the client's sales or collection owner, or the owner of the lead behind it, as
 * /api/staff/client/:code lets them in) or nobody's (lib/repClients.js). Collection used to be held to the clients assigned to it as customer service, and sales
 * held neither permission, so the dialog on a file they had open answered «خارج نطاق صلاحياتك» or «Permission denied».
 */
const { requireAnyPermission } = require('../middleware/auth');
const { belongsToAnotherRep } = require('./repClients');

const CERTIFICATE_DATA_REP_ROLES = Object.freeze(['sales', 'collection', 'sales_collection']);
const DESK = requireAnyPermission('manage_certificates', 'manage_financial');
const ANOTHER_REPS = 'العميل ده تبع زميل تاني — اطلب منه أو من خدمة العملاء';

const isCertificateDataRep = req => !req.isSuperAdmin && CERTIFICATE_DATA_REP_ROLES.includes(String(req.staffRecord?.role || '').toLowerCase());

/** The route guard, after requireAuth and requireAdminOrStaff. */
function requireCertificateDataWriter(req, res, next) {
  if (isCertificateDataRep(req)) return next();
  return DESK(req, res, next);
}

/**
 * For a rep: whether the client is theirs or nobody's — `client` carries assigned_sales_id, assigned_cs_id and lead_id. Everyone else: true (their own scope
 * is checked by the route).
 */
async function repMayWrite(db, req, client) {
  if (!isCertificateDataRep(req)) return true;
  if (!client) return false;
  const me = String(req.staffRecord?.id || '');
  if (!belongsToAnotherRep(client, me)) return true;
  if (!client.lead_id) return false;
  const [[lead]] = await db.query('SELECT assigned_sales_id, assigned_cs_id FROM leads WHERE id=? AND tenant_id=? LIMIT 1', [client.lead_id, req.tenantId]);
  return Boolean(lead && (String(lead.assigned_sales_id || '') === me || String(lead.assigned_cs_id || '') === me));
}

module.exports = { ANOTHER_REPS, CERTIFICATE_DATA_REP_ROLES, isCertificateDataRep, requireCertificateDataWriter, repMayWrite };
