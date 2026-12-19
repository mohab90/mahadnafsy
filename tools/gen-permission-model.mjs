#!/usr/bin/env node
// Writes admin/constants/permissionModel.generated.ts from api/constants/permissions.js: the jobs, the permission keys, each job's default grid, its data scope,
// the full-access jobs, the actions a screen brings, the client-database jobs and the lecturer jobs. The server's file is the one place they are written; the
// admin panel reads this copy (A3, 6 Dec 2026: the two were hand-written twice, «keep in sync manually»). A test regenerates it and fails on any difference.
import { writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
export const GENERATED_PATH = join(ROOT, 'admin/constants/permissionModel.generated.ts');

const json = value => JSON.stringify(value, null, 2);
export function generatedText() {
  const model = require(join(ROOT, 'api/constants/permissions.js'));
  const { FINE_PERMISSIONS } = require(join(ROOT, 'api/constants/finePermissions.js'));
  const roleDefaults = Object.fromEntries(Object.entries(model.ROLE_PERMS).map(([role, perms]) => [role, perms === '*' ? '*' : [...perms]]));
  return `// Written by tools/gen-permission-model.mjs from api/constants/permissions.js. Do not edit by hand: change the server's file and run the tool.
export const ROLES = ${json(model.ROLES)} as const;
export const PERMISSIONS = ${json(model.PERMISSIONS)} as const;
/** The parts of the broad keys: api/constants/finePermissions.js. */
export const FINE_PERMISSIONS_DATA = ${json(FINE_PERMISSIONS)} as const;
export type FinePermissionKey = typeof FINE_PERMISSIONS_DATA[number]['key'];
export const ROLE_DEFAULT_PERMISSIONS_DATA: Record<string, readonly string[] | '*'> = ${json(roleDefaults)};
export const ROLE_DATA_SCOPE_DATA: Record<string, string> = ${json(model.DATA_SCOPE)};
export const FULL_ACCESS_ROLES_DATA: readonly string[] = ${json([...model.FULL_ACCESS_ROLES])};
export const SCREEN_ACTIONS_DATA: Record<string, readonly string[]> = ${json(model.SCREEN_ACTIONS)};
export const CLIENT_DB_ROLES_DATA: readonly string[] = ${json([...model.CLIENT_DB_ROLES])};
export const LECTURER_ROLES_DATA: readonly string[] = ${json([...model.LECTURER_JOB_ROLES])};
`;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(GENERATED_PATH, generatedText());
  console.log(`wrote ${GENERATED_PATH}`);
}
