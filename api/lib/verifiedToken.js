'use strict';
const jwt = require('jsonwebtoken');

// A request's sign-in token is checked once (6 Dec 2026 review, P10): the tenant resolver, the body-size gate and requireAuth / optionalAuth each verified the same
// signature again — three HMACs per request for one answer. The answer (the payload, or the error) is kept on the request, for that token and secret only.
const HELD = Symbol('verifiedToken');
const OPTIONS = Object.freeze({ algorithms: ['HS256'] });

function verifyOnce(req, token, secret) {
  const held = req ? req[HELD] : null;
  if (held && held.token === token && held.secret === secret) {
    if (held.error) throw held.error;
    return held.payload;
  }
  let entry;
  try { entry = { token, secret, payload: jwt.verify(token, secret, OPTIONS) }; } catch (error) { entry = { token, secret, error }; }
  if (req) req[HELD] = entry;
  if (entry.error) throw entry.error;
  return entry.payload;
}

module.exports = { verifyOnce };
