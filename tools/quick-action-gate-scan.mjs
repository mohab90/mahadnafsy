#!/usr/bin/env node
// The third navigation surface.
//
// StaffHomeTab renders a row of quick-action buttons on «ملفي الشخصي» — the page
// every employee lands on. Each one navigates to a tab key, and nothing checks
// those keys against the role's permissions: the sidebar is filtered at render
// time and the role bars now have their own scan, but these are a third
// hand-written list.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const require_ = createRequire(import.meta.url);
const { ROLE_PERMS, FULL_ACCESS_ROLES } = require_(path.join(ROOT, 'api/constants/permissions.js'));

const read = rel => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const codeOnly = s => s.replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/\{\/\*[\s\S]*?\*\/\}/g, '')
  .split('\n').map(l => l.replace(/(^|\s)\/\/[^\n]*/, '$1')).join('\n');

const gates = codeOnly(read('admin/pages/dashboard/dashboardShared.tsx') + '\n' + read('admin/pages/dashboard/tabPermissionMap.ts'));
const home = codeOnly(read('admin/pages/dashboard/tabs/StaffHomeTab.tsx'));

// `null` in the map is a tab that belongs to whoever opens it — their profile,
// their HR file — and needs no permission at all.
const EVERY_STAFF_MEMBER = Symbol('every staff member');
const gateFor = tab => {
  const m = gates.match(new RegExp('\\b' + tab + ":\\s*(null|\\[[^\\]]*\\]|'[a-z_]+')"));
  if (!m) return null;
  if (m[1] === 'null') return EVERY_STAFF_MEMBER;
  return (m[1].match(/'([a-z_]+)'/g) || []).map(x => x.replace(/'/g, ''));
};

// The base list every role gets.
const baseBlock = home.slice(home.indexOf('const base = ['), home.indexOf('];', home.indexOf('const base = [')));
const base = [...baseBlock.matchAll(/tab: '([a-z_]+)'/g)].map(m => m[1]);

// The rest of the row: one entry per kind of work, each with the permission it
// needs and, where the work is one team's, the roles that do it. The list used
// to be a stack of `if (['sales', …].includes(role))` blocks, which offered a
// screen by job title while the screen itself asks for a permission — so a
// permission granted in الإعدادات never reached this row, and a role that had
// been trimmed still saw the button.
const byWorkBlock = home.slice(home.indexOf('const byWork'), home.indexOf('];', home.indexOf('const byWork')));
const extra = [];
for (const line of byWorkBlock.split('\n')) {
  const tab = (line.match(/tab: '([a-z_]+)'/) || [])[1];
  if (!tab) continue;
  const when = line.split('when:')[1] || '';
  const perms = [...when.matchAll(/can\('([a-z_]+)'\)/g)].map(m => m[1]);
  const roleList = (when.match(/\[([^\]]+)\]\.includes\(role\)/) || [])[1];
  extra.push({
    tab,
    perms,
    roles: roleList ? [...roleList.matchAll(/'([a-z_]+)'/g)].map(m => m[1]) : null,
  });
}

/** Would this entry be drawn for a role holding `held`? */
const offeredTo = (entry, role, held) =>
  entry.perms.every(p => held.has(p)) && (!entry.roles || entry.roles.includes(role));

const findings = [];
for (const [role, perms] of Object.entries(ROLE_PERMS)) {
  if (perms === '*' || FULL_ACCESS_ROLES.includes(role)) continue;
  const held = new Set(perms);
  const offered = [...base, ...extra.filter(e => offeredTo(e, role, held)).map(e => e.tab)];
  for (const tab of offered) {
    const allowed = gateFor(tab);
    if (allowed === EVERY_STAFF_MEMBER) continue;
    if (allowed === null) { findings.push(`${role} · ${tab} — no gate (the sidebar would hide it)`); continue; }
    if (!allowed.some(p => held.has(p))) {
      findings.push(`${role} · ${tab} — needs ${allowed.join(' or ')}, role holds none`);
    }
  }
}

if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ base, extra: extra.length, findings }));
  process.exit(0);
}

console.log(`base actions (every role): ${base.join(', ')}`);
console.log(`role-conditional actions : ${extra.length}`);
console.log('');
console.log(`quick actions offered to a role that cannot open them: ${findings.length}`);
findings.forEach(f => console.log('  ' + f));
