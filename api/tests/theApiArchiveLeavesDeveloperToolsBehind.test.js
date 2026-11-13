'use strict';
/**
 * The API archive the server unpacks held the retired upload scripts, the developer's SSH tunnel and a Windows launcher
 * (14 Nov 2026 live audit). They are not needed there: nothing in deploy/*.sh, the systemd units or the package scripts runs them
 * (the one reference is the root `start:tunnel`, which a developer runs from the repository). tools/prepare-release.mjs now
 * packs `git archive <commit>:api` without them; this runs that very command and reads the archive back.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { spawnSync } = require('node:child_process');
const { ROOT, read } = require('./support/repo');

const excluded = () => {
  const match = read('tools/prepare-release.mjs').match(/const API_ONLY_FOR_DEVELOPERS = \[([^\]]+)\];/);
  assert.ok(match, 'the list is in the release script');
  return [...match[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
};

/** The file names of a tar stream, from its 512-byte headers (git archive writes a pax header first; only plain names are used here). */
const namesOf = buffer => {
  const names = [];
  for (let at = 0; at + 512 <= buffer.length;) {
    const name = buffer.subarray(at, at + 100).toString('utf8').replace(/\0.*$/s, '');
    if (!name) break;
    names.push(name);
    const size = parseInt(buffer.subarray(at + 124, at + 136).toString('ascii').replace(/\0.*$/s, '').trim() || '0', 8);
    at += 512 + Math.ceil(size / 512) * 512;
  }
  return names;
};

test('the retired scripts, the tunnel and the Windows launcher are left out of the archive, and the server is not', () => {
  const left = excluded();
  assert.deepEqual([...left].sort(), ['deploy_api.cjs', 'start-api.bat', 'tunnel.js', 'upload_and_restart.cjs', 'upload_env.cjs', 'upload_env_and_restart.cjs']);
  // Without the exclusion they are in the tree this archives (they stay in the repository), so the check cannot pass on an empty listing.
  const whole = spawnSync('git', ['archive', '--format=tar', 'HEAD:api'], { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 });
  if (whole.status !== 0) return; // no git history here (an export of the source): nothing to read the archive from
  const all = namesOf(whole.stdout);
  for (const file of left) assert.ok(all.includes(file), `${file} is in api/`);

  const packed = spawnSync('git', ['archive', '--format=tar', 'HEAD:api', '--', ...left.map(file => `:(exclude)${file}`)], { cwd: ROOT, maxBuffer: 256 * 1024 * 1024 });
  assert.equal(packed.status, 0, String(packed.stderr));
  const names = namesOf(packed.stdout);
  for (const file of left) assert.ok(!names.includes(file), `${file} is still in the archive`);
  for (const needed of ['server.js', 'worker.js', 'package.json', 'package-lock.json', 'watchdog.sh', 'supervisor.js']) assert.ok(names.includes(needed), `${needed} must ship`);
  assert.ok(names.some(name => name.startsWith('migrations/')), 'the migrations ship');
});

test('what the archive leaves out is not run by the server side or by the package scripts', () => {
  const left = excluded();
  const units = fs.readdirSync(path.join(ROOT, 'deploy', 'systemd')).map(name => `deploy/systemd/${name}`);
  const shipped = ['deploy-release.sh', 'deploy/activate-release.sh', 'deploy/activate-static-release.sh', 'deploy/vps-activate.sh', 'api/package.json', ...units]
    .map(read).join('\n');
  assert.ok(units.length >= 4, 'the units were found');
  for (const file of left) assert.ok(!shipped.includes(file), `${file} is run by a deploy script or an API package script`);
});
