'use strict';
/**
 * The public site's address, in one place.
 *
 * Twenty-odd call sites wrote `String(process.env.CLIENT_URL || 'https://mahadnafsy.com').replace(/\/+$/, '')`, each with its own
 * copy of the institute's address. Each still reads the environment variable it read before (CLIENT_URL, PUBLIC_SITE_URL or
 * SEO_SITE_URL); only the fallback and the trailing-slash trim are written once, here.
 */
const DEFAULT_SITE_URL = 'https://mahadnafsy.com';

/** The address from the named environment variable, without trailing slashes; the institute's own address when it is unset. */
function publicSiteUrl(envName = 'CLIENT_URL') {
  return String(process.env[envName] || DEFAULT_SITE_URL).replace(/\/+$/, '');
}

module.exports = { DEFAULT_SITE_URL, publicSiteUrl };
