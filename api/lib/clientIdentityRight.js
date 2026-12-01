'use strict';

/**
 * Who may change an EXISTING client's name, phone and second phone (1 Dec 2026, the owner): customer service and the administration — the owner, admin, the manager, and the online, Dokki and sales managers. Any other role
 * is refused, on every path that could change them; a save of theirs that carries the same values goes through, and so do its other fields. A new client, a lead, the
 * certificate's data and a client editing their own account are not asked here.
 */
const { completeForBranch, toIdentity } = require('./phoneNumber');

const ROLES = new Set(['support', 'admin', 'manager', 'online_manager', 'daqqi_manager', 'sales_collection_manager']);
const canEditClientIdentity = req => Boolean(req?.isSuperAdmin) || ROLES.has(String(req?.staffRecord?.role || '').toLowerCase());

const IDENTITY_LOCKED = Object.freeze({
  status: 403,
  body: { error: 'اسم العميل ورقمه ورقمه التاني بيتعدلوا من خدمة العملاء أو الإدارة بس — ابعتلهم التعديل.', code: 'CLIENT_IDENTITY_LOCKED' },
});

const nameOf = value => String(value ?? '').trim().replace(/\s+/g, ' ');
const phoneOf = (value, branch) => toIdentity(completeForBranch(value, branch)) || String(value ?? '').trim();

/** Whether what was sent would change the stored name or numbers; a field that was not sent changes nothing. `stored`: { name, phone, phone2, branch }. */
function changesIdentity(stored, sent) {
  if (sent.name !== undefined && nameOf(sent.name) !== nameOf(stored.name)) return true;
  return ['phone', 'phone2'].some(key => sent[key] !== undefined && phoneOf(sent[key], stored.branch) !== phoneOf(stored[key], stored.branch));
}

module.exports = { IDENTITY_LOCKED, canEditClientIdentity, changesIdentity };
