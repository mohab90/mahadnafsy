'use strict';
// Code-quality report 17 Nov 2026: ONLINE_EGYPT was named in 13 maps in five spellings, so a screen could show «أونلاين مصر» where another said «أونلاين محلي (مصر)» and a new
// screen copied the map again. The wording lives in shared/branchLabels.ts (admin, client) and api/lib/branches.js (server); nothing else may spell a branch's label out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');
const nm = path.join(ROOT, 'admin', 'node_modules');
let esbuild = null;
try { esbuild = require(path.join(nm, 'esbuild')); } catch { /* not installed */ }

test('the server and the screens say each branch the same way', { skip: !esbuild && 'esbuild not installed' }, () => {
  const out = esbuild.buildSync({ entryPoints: [path.join(ROOT, 'shared', 'branchLabels.ts')], bundle: true, write: false, format: 'cjs', platform: 'node', logLevel: 'silent' });
  const module = { exports: {} };
  new Function('module', 'exports', out.outputFiles[0].text)(module, module.exports);
  const { BRANCH_LABELS_AR: shared } = module.exports;
  const { BRANCH_LABELS_AR: server, branchNameAr } = require('../lib/branches');
  assert.deepEqual({ ...server }, { ...shared });
  assert.equal(branchNameAr('branch-online-egypt'), shared.ONLINE_EGYPT);
  assert.equal(branchNameAr('daqqi'), shared.DAQQI);
  assert.equal(branchNameAr('طنطا الإداري'), 'طنطا الإداري');
  assert.equal(branchNameAr(''), '—');
});

function sourceFiles(dir, found = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    if (['node_modules', 'dist', 'build', 'tests', '.git'].includes(entry.name)) continue;
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) sourceFiles(full, found);
    else if (/\.(ts|tsx|js|cjs|mjs)$/.test(entry.name)) found.push(full);
  }
  return found;
}

test('no file keeps a label map of its own for the branches', () => {
  const allowed = new Set(['shared/branchLabels.ts', 'api/lib/branches.js']);
  const offenders = [];
  for (const area of ['admin', 'client', 'shared', 'api/lib', 'api/routes']) {
    for (const file of sourceFiles(path.join(ROOT, area))) {
      const relative = path.relative(ROOT, file).split(path.sep).join('/');
      if (allowed.has(relative)) continue;
      fs.readFileSync(file, 'utf8').split('\n').forEach((line, index) => {
        // `ONLINE_EGYPT: 'أونلاين …'` — the key followed by words a person reads
        if (/\bONLINE_EGYPT\s*:\s*['"`][^'"`]*[\u0600-\u06FF]/.test(line)) offenders.push(`${relative}:${index + 1}`);
      });
    }
  }
  assert.deepEqual(offenders, [], 'import BRANCH_LABELS_AR (shared/branchLabels.ts, api/lib/branches.js) instead of writing the labels again');
});
