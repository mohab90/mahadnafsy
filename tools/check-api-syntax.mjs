#!/usr/bin/env node

import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import Module from 'node:module';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(path.dirname(fileURLToPath(import.meta.url))), 'api');
const files = [];

function visit(directory) {
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === 'node_modules') continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) visit(absolute);
    else if (/\.(?:cjs|mjs|js)$/.test(entry.name)) files.push(absolute);
  }
}

visit(root);
const failures = [];
// Compiled here, as CommonJS, without running anything: a file that compiles is sound. Only a file that does not (an ES module, or a real error) is
// handed to `node --check`, which has the last word — one process per file for all 2,000 took minutes of every release (6 Dec 2026).
const compiles = file => {
  try {
    new vm.Script(Module.wrap(fs.readFileSync(file, 'utf8').replace(/^#!.*/, '')), { filename: file });
    return true;
  } catch { return false; }
};
for (const file of files) {
  if (!file.endsWith('.mjs') && compiles(file)) continue;
  const result = spawnSync(process.execPath, ['--check', file], {
    encoding: 'utf8',
    windowsHide: true,
    shell: false,
  });
  if (result.status !== 0) failures.push({
    file: path.relative(root, file),
    error: String(result.stderr || result.stdout).trim(),
  });
}

if (failures.length) {
  for (const failure of failures) console.error(`[syntax] ${failure.file}\n${failure.error}`);
  process.exit(1);
}
console.log(`[syntax] PASS ${files.length} API JavaScript files`);
