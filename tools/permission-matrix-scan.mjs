#!/usr/bin/env node
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { PERMISSIONS } = require(join(ROOT, 'api/constants/permissions.js'));
const { CONTENT_PERMISSIONS } = require(join(ROOT, 'api/lib/contentKeys.js'));
const validPermissions = new Set(Object.values(PERMISSIONS));

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const target = join(dir, entry.name);
    return entry.isDirectory() ? walk(target) : [target];
  }).filter(file => file.endsWith('.js'));
}

// requireChannel: the inbox and «واتسابي» by job — manage_inbox, or the sales and
// collection roles (api/constants/permissions.js canUseChannel).
// requireCertificateDataWriter: a client's certificate data — manage_certificates / manage_financial, or the sales and collection jobs on their own or nobody's
// clients (api/lib/certificateDataAccess.js).
const GUARD_PATTERN = /requireSelfScope|requireContentChange|requirePermission|requireAnyPermission|requireChannel|requireCertificateDataWriter|requireAdmin\b|requireSuperAdmin|requirePlatformAdmin|requireAdminOrOnlineManager|requireAdministration|administrationOr\(/;

// Guard lists are frequently hoisted into a shared array and spread into the
// route (`const view = [requireAuth, requireAdminOrStaff, requirePermission(..)]`
// … `router.get(path, ...view, handler)`). Read those back so a spread reads
// the same as the inline form to everything below.
function guardArrays(source) {
  const arrays = new Map();
  for (const match of source.matchAll(/const\s+([A-Za-z_$][\w$]*)\s*=\s*\[([^\]]*?)\];/g)) {
    if (/require(?:Auth|AdminOrStaff|Permission|AnyPermission|Channel)/.test(match[2])) arrays.set(match[1], match[2]);
  }
  return arrays;
}

function expandGuards(middleware, arrays) {
  let expanded = middleware;
  // The whole name: `...manage` is the head of `...managePay`, and splitting on the prefix glued one array's guards onto another route's.
  for (const [name, body] of arrays) expanded = expanded.replace(new RegExp(`\\.\\.\\.${name.replace(/\$/g, '\\$')}(?![\\w$])`, 'g'), () => body);
  return expanded;
}

export function scanPermissionMatrix() {
  const unguardedStaffRoutes = [];
  const unknownRoutePermissions = [];
  let staffRoutesExamined = 0;
  for (const file of walk(join(ROOT, 'api/routes'))) {
    const source = readFileSync(file, 'utf8');
    const arrays = guardArrays(source);
    // Every mounted route, not just /api/admin|staff. The old pattern anchored
    // on those two prefixes, so POST /api/messaging/channels/:id/test — staff
    // authenticated, no permission named — was never examined and the scan
    // still reported a closed matrix. What makes a route in scope is the guard
    // it carries, not the words in its path.
    const routePattern = /router\.(get|post|put|patch|delete)\(\s*(['"`])([^'"`]+)\2([\s\S]*?)async\s*\(/g;
    let route;
    while ((route = routePattern.exec(source))) {
      const middleware = expandGuards(route[4], arrays);
      if (!/requireAdminOrStaff/.test(middleware)) continue;
      staffRoutesExamined++;
      if (!GUARD_PATTERN.test(middleware)) {
        unguardedStaffRoutes.push(`${relative(ROOT, file)}:${route[1].toUpperCase()} ${route[3]}`);
      }
    }
    for (const match of source.matchAll(/require(?:Any)?Permission\(([^)]*)\)/g)) {
      for (const token of match[1].matchAll(/['"]([a-z_]+)['"]/g)) {
        if (!validPermissions.has(token[1])) {
          unknownRoutePermissions.push(`${relative(ROOT, file)}:${token[1]}`);
        }
      }
    }
  }

  const navigation = readFileSync(join(ROOT, 'admin/pages/dashboard/navigation.tsx'), 'utf8');
  const dashboard = readFileSync(join(ROOT, 'admin/pages/dashboard/dashboardShared.tsx'), 'utf8') + '\n' + readFileSync(join(ROOT, 'admin/pages/dashboard/tabPermissionMap.ts'), 'utf8');
  // The panel's keys are generated from the server's file (tools/gen-permission-model.mjs, A3); the registry is read where it is written.
  const frontendPermissions = readFileSync(join(ROOT, 'admin/constants/permissionModel.generated.ts'), 'utf8');
  // Comments come out before the union is read. The declaration ends at the
  // first `;`, and the merged-menu refactor put a prose `;` in the comment
  // directly beneath `export type TabKey =` — so the capture stopped inside the
  // comment, matched no quoted keys, and the scan reported 0 tabs. unmappedTabs
  // is `tabKeys.filter(...)`, so an empty list of keys yields an empty list of
  // violations: the check that every dashboard tab names a permission was
  // passing because it had nothing left to look at.
  const stripComments = source => source
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
  const tabType = stripComments(navigation).match(/export type TabKey\s*=([\s\S]*?);/)?.[1] || '';
  const tabMap = dashboard.match(/const TAB_PERMISSION_MAP[\s\S]*?= \{([\s\S]*?)\n\};/)?.[1] || '';
  const tabKeys = [...tabType.matchAll(/'([^']+)'/g)].map(match => match[1]);
  // A tab names one permission, or a list of them where any one opens it. The
  // list form arrived with the merged screens: التكاملات holds seven that were
  // gated four different ways. Reading only the single form counted both merged
  // tabs as unmapped — which is the loudest way for this scan to be wrong, since
  // it reports a permission hole exactly where the gate got broader, not weaker.
  // `null` is the third form: a tab that belongs to whoever opens it — their
  // profile, their HR file — which every staff member reaches and which names
  // no permission. Mapped, deliberately, to nothing.
  const mappedTabs = new Map(
    [...tabMap.matchAll(/^\s*([a-z_]+):\s*(null|\[[^\]]*\]|'[a-z_]+')/gm)].map(match => [
      match[1],
      [...match[2].matchAll(/'([a-z_]+)'/g)].map(inner => inner[1]),
    ])
  );
  const unmappedTabs = tabKeys.filter(key => !mappedTabs.has(key));
  const unknownTabPermissions = [...mappedTabs]
    .flatMap(([tab, permissions]) => permissions
      .filter(permission => !validPermissions.has(permission))
      .map(permission => `${tab}:${permission}`));

  const frontendRegistry = frontendPermissions.match(/export const PERMISSIONS = \{([\s\S]*?)\} as const/)?.[1] || '';
  const frontendTokens = new Set([...frontendRegistry.matchAll(/:\s*['"]([a-z_]+)['"]/g)].map(match => match[1]));
  const permissionRegistryDrift = [
    ...[...validPermissions].filter(token => !frontendTokens.has(token)).map(token => `missing-frontend:${token}`),
    ...[...frontendTokens].filter(token => !validPermissions.has(token)).map(token => `missing-backend:${token}`),
  ];

  return {
    unguardedStaffRoutes,
    unknownRoutePermissions,
    unmappedTabs,
    unknownTabPermissions,
    permissionRegistryDrift,
    routeFiles: walk(join(ROOT, 'api/routes')).length,
    // Reported so "0 violations" can be read against how much was actually
    // looked at. The previous scan examined 328 staff routes and called the
    // matrix closed; 64 more existed that it never opened.
    staffRoutesExamined,
    tabCount: tabKeys.length,
  };
}

/**
 * Every staff route that names permissions in its guards, as { file, verb, path, needs }, where `needs` is an AND of ORs: requirePermission('a') is [['a']],
 * requireAnyPermission('b','c') is [['b','c']], and a route carrying both is [['a'],['b','c']]. A route that also asks for the administrator
 * (requireAdmin, requireSuperAdmin) is `adminOnly`: the permission alone does not open it. The generated texts of the permission screen
 * (tools/gen-permission-routes.mjs) and the per-key route matrix (api/tests/integration/everyPermissionOpensItsRoutes.integration.test.js) read this one table.
 */
export function routePermissionTable() {
  const rows = [];
  for (const file of walk(join(ROOT, 'api/routes')).sort()) {
    const source = readFileSync(file, 'utf8');
    const arrays = guardArrays(source);
    const routePattern = /router\.(get|post|put|patch|delete)\(\s*(['"`])([^'"`]+)\2/g;
    let route;
    while ((route = routePattern.exec(source))) {
      // The guards are the arguments of this one call, up to its handler: a handler that is a named function ends the call without an `async (`, and reading on
      // to the next `async (` put the NEXT route's guards on this one.
      let depth = 1; let at = routePattern.lastIndex;
      while (at < source.length && depth > 0) { const ch = source[at]; if (ch === '(') depth += 1; else if (ch === ')') depth -= 1; at += 1; }
      let call = source.slice(routePattern.lastIndex, at);
      const handlerAt = call.search(/(?:async\s*)?(?:function\b|\([^()]*\)\s*=>)/);
      if (handlerAt >= 0) call = call.slice(0, handlerAt);
      // PATCH /api/admin/content asks key by key (api/lib/contentKeys.js): any of the page permissions opens it for its own keys.
      const middleware = expandGuards(call, arrays).replace(/\brequireContentChange\b/g, `requireAnyPermission(${CONTENT_PERMISSIONS.map(key => `'${key}'`).join(', ')})`);
      if (!/requireAdminOrStaff/.test(middleware)) continue;
      const needs = [];
      // administrationOr('key') (api/lib/administration.js): the administration, or whoever holds the key — the key opens it.
      for (const match of middleware.replace(/administrationOr\(|requirePermissionOrSelf\(/g, 'requirePermission(').matchAll(/require(Any)?Permission\(([^)]*)\)/g)) {
        const keys = [...match[2].matchAll(/['"]([a-z_]+)['"]/g)].map(token => token[1]);
        if (keys.length) needs.push(match[1] ? keys : [keys[0]]);
      }
      if (!needs.length) continue;
      rows.push({
        file: relative(ROOT, file).replace(/\\/g, '/'),
        verb: route[1].toUpperCase(),
        path: route[3],
        needs,
        adminOnly: /requireAdmin\b(?!OrStaff)|requireSuperAdmin/.test(middleware.replace(/requireAdminOrStaff/g, '')),
      });
    }
  }
  return rows;
}

/** For each permission key: how many reads and how many writes of the server it opens (alone or as one of several). */
export function routeCountsByKey() {
  const counts = {};
  for (const row of routePermissionTable()) {
    if (row.adminOnly) continue;
    for (const key of new Set(row.needs.flat())) {
      counts[key] = counts[key] || { read: 0, write: 0 };
      counts[key][row.verb === 'GET' ? 'read' : 'write'] += 1;
    }
  }
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b)));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const result = scanPermissionMatrix();
  const failures = Object.entries(result).filter(([, value]) => Array.isArray(value) && value.length);
  if (process.argv.includes('--list')) {
    for (const [group, values] of failures) {
      console.log(`${group}:`);
      values.forEach(value => console.log(`  ${value}`));
    }
  }
  console.log(`Permission matrix: ${result.routeFiles} route files, ${result.staffRoutesExamined} staff routes examined, ${result.tabCount} dashboard tabs, ${failures.reduce((sum, [, values]) => sum + values.length, 0)} violation(s)`);
  if (failures.length) process.exitCode = 1;
}
