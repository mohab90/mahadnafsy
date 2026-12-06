'use strict';
/**
 * Whose clients a rep may see in the refunds (owner, 22 Nov 2026; the tickets are narrower since 6 Dec 2026 — routes/support.js ticketScope): the sales, collection and reception roles work these screens as a
 * source of new clients. A rep sees the problems and refunds of the clients assigned to THEM and of clients assigned to nobody; a client assigned to another
 * rep is that rep's alone. Admins, managers and support keep their own scope.
 */
const REP_ROLES = Object.freeze(['sales', 'collection', 'sales_collection', 'reception_daqqi', 'reception_tagamoa']);

const isRepStaff = (req, staff = req.staffRecord) => !req.isSuperAdmin && REP_ROLES.includes(String(staff?.role || '').toLowerCase());

/** SQL true for a client that belongs to somebody else: it has a sales or a customer-service owner and neither is `staffId`. */
function otherRepsClientSql(alias, staffId) {
  const sales = `COALESCE(${alias}.assigned_sales_id,'')`;
  const cs = `COALESCE(${alias}.assigned_cs_id,'')`;
  return { sql: `((${sales}<>'' OR ${cs}<>'') AND ${sales}<>? AND ${cs}<>?)`, params: [staffId || '', staffId || ''] };
}

/** The same rule on a row already read (it carries assigned_sales_id and assigned_cs_id). */
function belongsToAnotherRep(record, staffId) {
  const sales = String(record?.assigned_sales_id || '');
  const cs = String(record?.assigned_cs_id || '');
  return Boolean((sales || cs) && sales !== String(staffId || '') && cs !== String(staffId || ''));
}

module.exports = { REP_ROLES, isRepStaff, otherRepsClientSql, belongsToAnotherRep };
