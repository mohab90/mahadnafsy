#!/usr/bin/env node
// Writes admin/constants/permissionRoutes.generated.ts: for each permission key, how many reads and writes of the server it opens, read from the routes'
// own guards (tools/permission-matrix-scan.mjs). The permission screen shows it under each key, so the text cannot go stale; a test regenerates it and
// fails on any difference.
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { routeCountsByKey } from './permission-matrix-scan.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const GENERATED_PATH = join(ROOT, 'admin/constants/permissionRoutes.generated.ts');
export const generatedText = () => `// Written by tools/gen-permission-routes.mjs from the routes' own guards. Do not edit by hand.
export const PERMISSION_ROUTE_COUNTS: Record<string, { read: number; write: number }> = ${JSON.stringify(routeCountsByKey(), null, 2)};
`;

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  writeFileSync(GENERATED_PATH, generatedText());
  console.log(`wrote ${GENERATED_PATH}`);
}
