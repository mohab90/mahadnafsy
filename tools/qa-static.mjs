#!/usr/bin/env node
// The static checks of a release (syntax, the three lints with their type checks, the unit tests, the quality checks), side by side rather than one after
// another: each is its own npm script and none reads what another writes, so the gate waits for the slowest one (the unit tests) instead of the sum of
// all six — 6 Dec 2026, the owner: «عند الرفع والنشر بياخد وقت طويل جدا». Each one's output is printed whole when it ends, so the log reads as before; any
// failure fails the whole, after every check has had its say.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
export const CHECKS = ['syntax:api', 'lint:api', 'lint:admin', 'lint:client', 'test:unit', 'quality'];

function run(script) {
  const started = Date.now();
  return new Promise(resolve => {
    // npm on Windows is npm.cmd, which Node (CVE-2024-27980) only spawns through a shell.
    const child = spawn(npm, ['run', script], { cwd: root, env: process.env, windowsHide: true, shell: process.platform === 'win32' });
    const chunks = [];
    child.stdout.on('data', chunk => chunks.push(chunk));
    child.stderr.on('data', chunk => chunks.push(chunk));
    child.on('error', error => chunks.push(Buffer.from(`${error.message}\n`)));
    child.on('close', code => {
      const seconds = Math.round((Date.now() - started) / 1000);
      process.stdout.write(`\n[qa-static] ── ${script}: ${code === 0 ? 'PASS' : `FAIL (${code})`} in ${seconds}s ──\n`);
      process.stdout.write(Buffer.concat(chunks));
      resolve({ script, ok: code === 0, seconds });
    });
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const started = Date.now();
  const results = await Promise.all(CHECKS.map(run));
  const failed = results.filter(result => !result.ok).map(result => result.script);
  console.log(`\n[qa-static] ${results.map(r => `${r.script} ${r.seconds}s`).join(' · ')} — ${Math.round((Date.now() - started) / 1000)}s in all`);
  if (failed.length) {
    console.error(`[qa-static] FAILED: ${failed.join(', ')}`);
    process.exit(1);
  }
  console.log('[qa-static] PASS');
}
