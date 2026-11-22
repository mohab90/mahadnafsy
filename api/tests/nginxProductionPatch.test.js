'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { patch, SITE_ROUTES, ADMIN_ROUTES } = require('../../deploy/nginx/patch-production-nginx.cjs');

// The VPS's file as it was on 14 Nov 2026 (its two server blocks, the default one and the redirects), written out as it stands there.
const API_BLOCKS = snippet => `    location /api/ {
        include /etc/nginx/snippets/${snippet};
        proxy_pass http://127.0.0.1:3001;
        proxy_http_version 1.1;
        proxy_set_header Host $host;
    }

    location /uploads/ {
        include /etc/nginx/snippets/${snippet};
        proxy_pass http://127.0.0.1:3001;
        add_header Cache-Control "public, max-age=86400";
    }

    location /assets/ {
        include /etc/nginx/snippets/${snippet};
        add_header Cache-Control "public, max-age=31536000, immutable";
    }

    location = /sw.js {
        include /etc/nginx/snippets/${snippet};
        add_header Cache-Control "no-cache, no-store, must-revalidate";
    }

    location / {
        include /etc/nginx/snippets/${snippet};
        add_header Cache-Control "no-cache, no-store, must-revalidate";
        try_files $uri $uri/ /index.html;
    }

    listen 443 ssl http2; # managed by Certbot
    ssl_certificate /etc/letsencrypt/live/mahadnafsy.com/fullchain.pem; # managed by Certbot
`;
const PRODUCTION = `server {
    server_name mahadnafsy.com www.mahadnafsy.com;
    root /var/www/mahadnafsy.com;
    index index.html;

${API_BLOCKS('mahad-security.conf')}}

server {
    server_name admin.mahadnafsy.com;
    root /var/www/admin.mahadnafsy.com;
    index index.html;

${API_BLOCKS('mahad-security-admin.conf')}}

server {
    listen 80 default_server;
    server_name _;
    location / {
        include /etc/nginx/snippets/mahad-security.conf;
        return 200 'mahad VPS';
    }
}
`;

const blocksOf = text => text.split(/\n(?=server \{)/);

test('the two «location /» blocks are replaced and everything else is kept byte for byte', () => {
  const out = patch(PRODUCTION);
  for (const line of ['listen 443 ssl http2; # managed by Certbot', 'proxy_pass http://127.0.0.1:3001;', 'location = /sw.js {', 'return 200 \'mahad VPS\';']) {
    assert.equal(out.split(line).length, PRODUCTION.split(line).length, `${line} must be untouched`);
  }
  assert.ok(!out.includes('try_files $uri $uri/ /index.html;'), 'the redirecting form is gone');
  assert.equal((out.match(/try_files \$uri \$uri\/index\.html =404;/g) || []).length, 2, 'both hosts answer an unknown address with a 404');
  assert.equal((out.match(/error_page 404 \/index\.html;/g) || []).length, 3, 'and carry the app: the root of each host and the course pages');
});

test('the site gets the sitemap and course pages from the API, the admin only its own pages', () => {
  const [site, admin] = blocksOf(patch(PRODUCTION));
  assert.match(site, /location = \/sitemap\.xml \{[\s\S]*proxy_pass http:\/\/127\.0\.0\.1:3001\/api\/seo\/sitemap\.xml;/);
  assert.match(site, /location ~ \^\/\(c\|course\|bundle\)\/\[\^\/\]\+\/\?\$ \{[\s\S]*proxy_pass http:\/\/127\.0\.0\.1:3001\/api\/seo\/page\$request_uri;/);
  assert.match(site, /location @site_files \{/);
  assert.ok(!/api\/seo/.test(admin), 'the admin has no course pages');
  assert.ok(admin.includes(`location ~ ^/(${ADMIN_ROUTES})(/|$)`));
  assert.ok(site.includes(`location ~ ^/(${SITE_ROUTES})(/|$)`));
});

test('the course-page location comes before the list of routes (the list holds c, course and bundle too), and «location /» comes last', () => {
  const [site] = blocksOf(patch(PRODUCTION));
  const at = needle => site.indexOf(needle);
  assert.ok(at('location ~ ^/(c|course|bundle)/') < at(`location ~ ^/(${SITE_ROUTES})`));
  assert.ok(at(`location ~ ^/(${SITE_ROUTES})`) < at('location / {'));
});

test('braces stay balanced in every block', () => {
  for (const block of blocksOf(patch(PRODUCTION))) {
    assert.equal((block.match(/\{/g) || []).length, (block.match(/\}/g) || []).length);
  }
});

test('a second run changes nothing, and a file of another shape is refused untouched', () => {
  assert.throws(() => patch(patch(PRODUCTION)), /already patched/);
  assert.throws(() => patch('server { location / { try_files $uri =404; } }'), /nothing was changed/);
  assert.throws(() => patch(PRODUCTION.split('mahad-security-admin.conf').join('other.conf')), /nothing was changed/);
});

test('the lists are the ones in the repo\'s own example file', () => {
  const example = fs.readFileSync(path.join(__dirname, '..', '..', 'deploy', 'nginx', 'mahad-web.conf.example'), 'utf8');
  assert.ok(example.includes(`location ~ ^/(${SITE_ROUTES})(/|$) {`), 'the site list drifted from mahad-web.conf.example');
  assert.ok(example.includes(`location ~ ^/(${ADMIN_ROUTES})(/|$) {`), 'the admin list drifted from mahad-web.conf.example');
});

test('the admin host answers an old /login link with the app (which sends it to /auth), not a 404', () => {
  assert.ok(ADMIN_ROUTES.split('|').includes('login'));
  assert.match(fs.readFileSync(path.join(__dirname, '..', '..', 'admin', 'App.tsx'), 'utf8'), /path="\/login" element=\{<Navigate to="\/auth" replace \/>\}/);
});
