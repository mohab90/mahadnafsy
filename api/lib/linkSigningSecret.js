'use strict';
/**
 * The one secret that signs the links the site sends out and reads back (an enquiry's token, a rating link, a live-stream link).
 *
 * Four modules each had their own copy — JWT_SECRET, else AUTH_SECRET, else a word written in the code ('mahad-enquiry', 'mahad-live',
 * 'mahad-rating', 'mahad-consultation-rating') — so a server started without a secret would sign links anyone could forge from the
 * source. The server already refuses to start without JWT_SECRET (lib/token.js); this refuses too, rather than fall back to a known word.
 * The value read is the same as before (the raw JWT_SECRET first), so links already sent keep working. JWT_SECRET_FILE is read last.
 */
const { resolveSecret } = require('./secretResolver');

function linkSigningSecret() {
  const secret = process.env.JWT_SECRET || process.env.AUTH_SECRET || resolveSecret('JWT_SECRET');
  if (!secret) throw new Error('JWT_SECRET is not set: links cannot be signed');
  return secret;
}

module.exports = { linkSigningSecret };
