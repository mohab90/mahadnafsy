'use strict';

// The accounts the old import left behind that are not a person (live test, 17 Dec 2026: the biggest debtors in «أرصدة مستحقة» were accounts whose name is an
// invented …@mahad.com address and whose phone is a filler such as 8888888888 — 60–77 thousand pounds each, never paid, and every debt total counted them).
// Such an account is kept (nothing is deleted); it is only left out of what clients owe. The rule is narrow on purpose, both halves must hold:
//   1. the name is nothing but an e-mail address on an invented domain (the institute's own mahad.com family, lead.local, example.com …), and
//   2. the phone cannot reach anybody (empty, or a filler — lib/phoneNumber.js isRealPhone).
// A real client whose name was never typed but whose phone is real still owes; so does anybody with a real name.

const { isRealPhone } = require('./phoneNumber');
const { PLACEHOLDER_DOMAINS } = require('./loginEmailReadiness');

const ADDRESS = /^[^\s@]+@([^\s@]+\.[^\s@]+)$/;
// The domains staff made up for a client with no mailbox (routes/admin/subscribers.js refuses them on a new address for the same reason).
const INVENTED = /^(mahad|mahadnafsy|mahadnfsy)\.[a-z.]+$|^lead\.local$/;

/** Whether a name is only an address on an invented domain. */
function nameIsInventedAddress(name) {
  const match = ADDRESS.exec(String(name ?? '').trim().toLowerCase());
  if (!match) return false;
  const domain = match[1];
  return INVENTED.test(domain) || PLACEHOLDER_DOMAINS.has(domain) || /(^|\.)(invalid|local|test|localhost)$/.test(domain);
}

/** True for an import placeholder: its name is an invented address and its phone reaches nobody. `client` is a subscribers row ({ name, phone }). */
function isPlaceholderClient(client) {
  if (!client) return false;
  return nameIsInventedAddress(client.name) && !isRealPhone(client.phone);
}

module.exports = { isPlaceholderClient, nameIsInventedAddress };
