#!/usr/bin/env node
'use strict';
/**
 * One address per page on the public site (9 Dec 2026 report, items 28 and 29): www answers 301 to the bare name, and an address with a trailing
 * slash answers 301 to the one without. Adds two rules to the site's server block, in front of «location = /sitemap.xml» (which
 * patch-production-nginx.cjs put there and only the public site has). Run on the server after that one:
 *
 *   node patch-canonical-nginx.cjs --dry      # prints the new file, writes nothing
 *   node patch-canonical-nginx.cjs            # writes, runs nginx -t, puts the old file back if it fails
 *   systemctl reload nginx
 */
const fs = require('fs');
const { execFileSync } = require('child_process');

const MARK = '# one-address-per-page';
const RULES = [
  `    ${MARK}`,
  '    if ($host = www.mahadnafsy.com) {',
  '        return 301 https://mahadnafsy.com$request_uri;',
  '    }',
  '    # Not /api, /uploads or the root: only a page address that ends in a slash.',
  '    if ($request_uri ~ "^/(?!api/|uploads/|\\.well-known/)([^?]*[^/?])/+(\\?.*)?$") {',
  '        return 301 https://mahadnafsy.com/$1$2;',
  '    }',
  '',
  '',
].join('\n');

function patch(text) {
  if (text.includes(MARK)) throw Object.assign(new Error('already patched'), { already: true });
  const anchor = /^[ \t]*location = \/sitemap\.xml \{/gm;
  const found = (text.match(anchor) || []).length;
  if (found !== 1) throw new Error(`expected one «location = /sitemap.xml» (run patch-production-nginx.cjs first), found ${found}: nothing was changed`);
  return text.replace(anchor, line => `${RULES}${line}`);
}

module.exports = { patch };

if (require.main === module) {
  const file = (process.argv.find(a => a.startsWith('--file=')) || '').slice(7) || '/etc/nginx/sites-enabled/mahadnafsy';
  const before = fs.readFileSync(file, 'utf8');
  let after;
  try { after = patch(before); } catch (error) {
    if (error.already) { console.log('already patched: nothing to do'); process.exit(0); }
    console.error(error.message); process.exit(1);
  }
  if (process.argv.includes('--dry')) { console.log(after); process.exit(0); }
  fs.writeFileSync('mahadnafsy.before-canonical-patch', before);
  fs.writeFileSync(file, after);
  try {
    execFileSync('nginx', ['-t'], { stdio: 'inherit' });
    console.log(`\nnginx -t is ok. Now:  systemctl reload nginx\nTo undo:  cp mahadnafsy.before-canonical-patch ${file} && nginx -t && systemctl reload nginx`);
  } catch {
    fs.writeFileSync(file, before);
    console.error('\nnginx -t FAILED: the old file was put back, nothing changed.');
    process.exit(2);
  }
}
