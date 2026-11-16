'use strict';
// Code-quality report 17 Nov 2026: 19 admin and 29 site places end a request with `.catch(() => {})`; the harmful ones leave a screen blank instead of saying «حصل خطأ».
// The rule: a request that fills a screen shows its failure; background work (heartbeats, clipboard) may stay quiet — and says so with a comment inside the catch.
// This holds the number of EMPTY catches from growing; each one that is removed lowers the limit.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
// the limits as measured on 17 Nov 2026 (the three screens the report named — حسابي certificates, the analytics report, the activity backup — are already fixed); lower them as more go
const LIMIT = { admin: 29, client: 34 };

function files(dir, found = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'build'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) files(full, found);
    else if (/\.(ts|tsx)$/.test(entry.name)) found.push(full);
  }
  return found;
}

const EMPTY = /\.catch\(\s*\(\s*\)\s*=>\s*\{\s*\}\s*\)|\.catch\(\s*\(\s*\)\s*=>\s*undefined\s*\)|catch\s*(\([^)]*\))?\s*\{\s*\}/g;

for (const app of ['admin', 'client']) {
  test(`${app}: no more empty catches than the ${LIMIT[app]} measured`, () => {
    const found = [];
    for (const file of files(path.join(ROOT, app))) {
      const count = (fs.readFileSync(file, 'utf8').match(EMPTY) || []).length;
      if (count) found.push(`${path.relative(ROOT, file).split(path.sep).join('/')} ×${count}`);
    }
    const total = found.reduce((sum, line) => sum + Number(line.split('×')[1]), 0);
    assert.ok(total <= LIMIT[app], `${total} empty catches (limit ${LIMIT[app]}): ${found.join(', ')}`);
  });
}
