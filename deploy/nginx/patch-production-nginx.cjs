#!/usr/bin/env node
'use strict';

/**
 * Brings the VPS's own nginx file (/etc/nginx/sites-enabled/mahadnafsy: the public site and the admin, with Certbot's lines) up to what the app needs, by changing
 * ONLY the two «location /» blocks and adding the locations in front of them. Everything else in the file (Certbot's lines, /api/, /uploads/, /assets/, the redirects) is kept.
 *
 *   node patch-production-nginx.cjs            # writes the file, then runs nginx -t; a failing test puts the old file back
 *   node patch-production-nginx.cjs --dry      # prints the new file, writes nothing
 *   afterwards, by hand:  systemctl reload nginx
 *
 * What it fixes (found live on 14 Nov 2026):
 *   - every sitemap URL answered 301: «try_files $uri $uri/ …» redirects a directory to its trailing slash; «$uri/index.html» serves the same page at the address asked for;
 *   - every unknown address (/nonexistent, /.env, /wp-login.php, /c/no-such-course) answered 200 with the home page: the pages the app has are listed, any other address is a
 *     404 that still carries the app (it draws its own «not found»), and a course or bundle page asks the API (api/routes/seo-pages.js) whether it exists;
 *   - the sitemap comes from the API, so a course published since the last release is in it.
 * The lists below are the ones in deploy/nginx/mahad-web.conf.example; api/tests/nginxProductionPatch.test.js fails when they differ.
 * The old file is kept next to the script's working directory as mahadnafsy.before-404-patch.
 */

const fs = require('fs');
const { execFileSync } = require('child_process');

const SITE_ROUTES = 'eg|sa|usd|new|about|courses|course|c|bundles|bundle|consultations|community|institute-gallery|instructors|instructor|therapist-portal|lead|subscriber|dashboard|staff|client|auth|login|my-account|checkout|pay|payments|standalone-payment|success|thank-you|policies|privacy|terms|contact|faq|ticket-rating|activate|consultation-rating|consultation-reschedule|join|join-us|enroll|activate|certificate|rate';
const ADMIN_ROUTES = 'auth|login|dashboard|mahad|staff|client|lecturer-portal|therapist-portal|join|lead|subscriber';
const API = 'http://127.0.0.1:3001';

const PROXY = `        proxy_http_version 1.1;
        proxy_set_header Host $host;
        proxy_set_header X-Real-IP $remote_addr;
        proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto $scheme;
        proxy_connect_timeout 2s;
        proxy_read_timeout 5s;
        proxy_intercept_errors on;`;

// the «location /» of one server block, whatever the spacing, with the snippet that block includes
const rootBlock = snippet => new RegExp(
  `[ \\t]*location / \\{\\s*include /etc/nginx/snippets/${snippet.replace('.', '\\.')};\\s*add_header Cache-Control "no-cache, no-store, must-revalidate";\\s*try_files \\$uri \\$uri/ /index\\.html;\\s*\\}`, 'g');

const spaLocation = (routes, snippet) => `    location ~ ^/(${routes})(/|$) {
        include /etc/nginx/snippets/${snippet};
        add_header Cache-Control "no-cache, no-store, must-revalidate";
        try_files $uri $uri/index.html /index.html;
    }

    location / {
        include /etc/nginx/snippets/${snippet};
        add_header Cache-Control "no-cache, no-store, must-revalidate";
        try_files $uri $uri/index.html =404;
        error_page 404 /index.html;
    }`;

const siteBlocks = snippet => `    location = /sitemap.xml {
        include /etc/nginx/snippets/${snippet};
        proxy_pass ${API}/api/seo/sitemap.xml;
${PROXY}
        error_page 404 429 500 502 503 504 = @site_files;
    }

    location ~ ^/(c|course|bundle)/[^/]+/?$ {
        include /etc/nginx/snippets/${snippet};
        proxy_pass ${API}/api/seo/page$request_uri;
${PROXY}
        error_page 404 /index.html;
        error_page 429 500 502 503 504 = @site_files;
    }

    location @site_files {
        include /etc/nginx/snippets/${snippet};
        add_header Cache-Control "no-cache, no-store, must-revalidate";
        try_files $uri $uri/index.html /index.html;
    }

${spaLocation(SITE_ROUTES, snippet)}`;

function patch(text) {
  if (text.includes('location @site_files')) throw Object.assign(new Error('already patched'), { already: true });
  const site = rootBlock('mahad-security.conf');
  const admin = rootBlock('mahad-security-admin.conf');
  const found = (text.match(site) || []).length;
  const foundAdmin = (text.match(admin) || []).length;
  if (found !== 1 || foundAdmin !== 1) {
    throw new Error(`expected one «location /» for the site and one for the admin, found ${found} and ${foundAdmin}: nothing was changed`);
  }
  return text
    .replace(site, () => siteBlocks('mahad-security.conf'))
    .replace(admin, () => spaLocation(ADMIN_ROUTES, 'mahad-security-admin.conf'));
}

module.exports = { patch, SITE_ROUTES, ADMIN_ROUTES };

if (require.main === module) {
  const file = (process.argv.find(a => a.startsWith('--file=')) || '').slice(7) || '/etc/nginx/sites-enabled/mahadnafsy';
  const dry = process.argv.includes('--dry');
  const before = fs.readFileSync(file, 'utf8');
  let after;
  try { after = patch(before); } catch (error) {
    if (error.already) { console.log('already patched: nothing to do'); process.exit(0); }
    console.error(error.message); process.exit(1);
  }
  if (dry) { console.log(after); process.exit(0); }
  fs.writeFileSync('mahadnafsy.before-404-patch', before);
  fs.writeFileSync(file, after);
  try {
    execFileSync('nginx', ['-t'], { stdio: 'inherit' });
    console.log('\nnginx -t is ok. Now:  systemctl reload nginx\nTo undo:  cp mahadnafsy.before-404-patch ' + file + ' && nginx -t && systemctl reload nginx');
  } catch {
    fs.writeFileSync(file, before);
    console.error('\nnginx -t FAILED: the old file was put back, nothing changed.');
    process.exit(2);
  }
}
