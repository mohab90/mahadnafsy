'use strict';
/**
 * The sign-in token a request carries: the authToken cookie, else a Bearer header.
 *
 * One reader for the four places that read it (middleware/auth.js twice over, its
 * hasSignedToken, middleware/tenantContext.js). Three of them decoded the cookie
 * outside any try, so a cookie holding a broken %-sequence threw URIError and
 * the request failed with a server error instead of being treated as signed out
 * (QA 20). A cookie that cannot be decoded is no token; the header is still read.
 */
function requestToken(req) {
  const match = String(req?.headers?.cookie || '').match(/(?:^|;\s*)authToken=([^;]+)/);
  let token = null;
  if (match) {
    try { token = decodeURIComponent(match[1]); } catch { token = null; }
  }
  if (!token) {
    const header = String(req?.headers?.authorization || '');
    token = header.startsWith('Bearer ') ? header.slice(7) : null;
  }
  return token || null;
}

module.exports = { requestToken };
