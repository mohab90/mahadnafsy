'use strict';

const { hasPermission, FULL_ACCESS_ROLES } = require('../constants/permissions');

// Who a broadcast of each type is for. A notification addressed to a person
// by name is always theirs; these govern the unaddressed ones, which is where
// "every notification in the system" would otherwise mean an accountant reading
// HR notices and a receptionist reading refund decisions. A type absent from
// this map is general and goes to everyone.
//
// «سيسيتم الاشعارات لازم يتصلح بشكل جيد جدا للادارة وللموظفين». On 30 Sep
// 2026 every employee's bell carried other people's work: each lead handed to a
// rep («X تم تعيينه لـ: Sama Shosha», 1,182 in a week) went to all of sales;
// every failed message (1,355) went to everyone, the type being in no list;
// payments went to whoever held manage_payments, which every role now holds.
// The audience is a permission, or a role where the role is the audience —
// customer service for tickets, which sales also answer inbox for.
const MANAGEMENT = ['manage_sales_team'];
const ADMINS = ['manage_settings', 'manage_security'];
const TYPE_AUDIENCE = Object.freeze({
  payment: { perms: ['view_financial', 'manage_financial'] },
  refund: { perms: ['view_financial', 'manage_financial'] },
  reminder: { perms: ['view_financial', 'manage_financial'] },
  warning: { perms: ['view_financial', 'manage_financial'] },
  hr: { perms: ['view_hr', 'manage_hr'] },
  // Employees' documents running out (lib/documentExpiry.js): whoever reads the staff documents; the employee gets their own, addressed to them.
  document_expiry: { perms: ['view_staff_documents'] },
  ticket: { perms: MANAGEMENT, roles: ['support'] },
  // A client has just written to customer service (lib/ticketAlerts.js): the team that answers, not management.
  ticket_client_message: { perms: [], roles: ['support'] },
  // What the team escalates to the administration, in two kinds (lib/ticketEscalation.js).
  followup_team: { perms: MANAGEMENT },
  // Clients who attended three Dokki lectures without paying an instalment (lib/dokkiLateAlert.js): the Dokki team's.
  dokki_late: { perms: ['manage_daqqi'] },
  // Instalments not paid within 28 days of the last payment (lib/installmentLateAlert.js): management; the responsible employee gets their own, addressed to them.
  installment_late: { perms: MANAGEMENT },
  escalation_critical: { perms: MANAGEMENT },
  escalation_repeated: { perms: MANAGEMENT },
  lead: { perms: MANAGEMENT },
  info: { perms: MANAGEMENT },
  // A new sales offer is announced to the people who sell it: with management
  // alone as the audience, the reps the offer is for never heard of it.
  sales: { perms: MANAGEMENT, roles: ['sales', 'sales_collection'] },
  // The inbox bot handing a conversation over with nobody assigned: the team
  // that answers the inbox (lib/inboxBot.js), not every employee. A type missing
  // here goes to everyone — the accountant and HR read «البوت محتاج حد».
  inbox: { perms: MANAGEMENT, roles: ['sales', 'sales_collection'] },
  subscriber: { perms: MANAGEMENT },
  whatsapp: { perms: ['manage_leads'] },
  messenger: { perms: ['manage_leads'] },
  certificate: { perms: ['manage_certificates'] },
  consultation: { perms: ['manage_consultations'], roles: ['support'] },
  community: { perms: ['manage_community'] },
  system: { perms: ADMINS },
  alert: { perms: ADMINS },
  delivery_failed: { perms: ADMINS },
});

// «الإشعارات بتاعت الادارة ملهاش لازمة» (29 Nov 2026): the owner and the admin hold every permission, so every type above reached them — a rep's follow-ups,
// every «رسالة جديدة», every lead handed to somebody else. The administration is told of what needs a decision or a repair, and of nothing else: this
// list is the whole rule, for the bell and for the phone. Money waiting to be decided (payments, refunds, instalments paid late), staff requests (leave, advances,
// payouts), a ticket the team escalated, and the system itself failing (an alert, a channel that is really down). A rep's own work — follow-ups, leads, messages,
// consultations, certificates — stays with the rep and the managers who run them.
const ADMINISTRATION_TYPES = Object.freeze([
  'payment', 'refund', 'warning', 'hr', 'document_expiry', 'payroll',
  'ticket', 'escalation_critical', 'escalation_repeated', 'installment_late',
  'system', 'alert', 'delivery_failed',
]);

// What needs someone now — money going back, a problem escalated, a message that did not reach the client, a system warning — read first, counted apart:
// the owner's bell held 1,147 unread of every kind (2 Dec 2026), and the few that mattered were under the rest.
const URGENT_TYPES = Object.freeze(['refund', 'escalation_critical', 'escalation_repeated', 'warning', 'alert', 'delivery_failed']);

/** The owner's and the admin's accounts: the ones that hold everything and so need a list of what they are told. */
const isAdministration = staff => FULL_ACCESS_ROLES.includes(String(staff?.role || '').toLowerCase());

const inAudience = (staff, audience) =>
  (audience.roles || []).includes(String(staff?.role || '').toLowerCase())
  || audience.perms.some(perm => hasPermission(staff, perm));

/** The broadcast types this employee's bell shows. */
const visibleBroadcastTypes = staff => (isAdministration(staff)
  ? [...ADMINISTRATION_TYPES]
  : Object.entries(TYPE_AUDIENCE).filter(([, audience]) => inAudience(staff, audience)).map(([type]) => type));

module.exports = { TYPE_AUDIENCE, ADMINISTRATION_TYPES, URGENT_TYPES, isAdministration, inAudience, visibleBroadcastTypes };
