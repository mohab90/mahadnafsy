'use strict';
/**
 * 2 Dec 2026, the owner: «لو غيرت اسم العميل كل مكان مذكور فيه يتغير». Every file that writes a client's name or number writes its copies with it
 * (lib/clientIdentityCopies.js). A new writer that does not is found here, not by a client with two names.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
// Erasing a person at their request empties every table itself.
const APART = new Set(['lib/privacyService.js']);
const files = dir => fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true }).flatMap(entry => (entry.isDirectory() ? files(`${dir}/${entry.name}`) : entry.name.endsWith('.js') ? [`${dir}/${entry.name}`] : []));
const WRITES = /UPDATE subscribers(?: \w+)?\s+SET\s[^;]*?(?:^|[\s,.(])(?:name|phone)\s*=\s*(?:\?|COALESCE|IF|\$)/;

test('whoever writes a client\'s name or number writes every copy of it', () => {
  const found = [];
  for (const file of [...files('routes'), ...files('lib')]) {
    const source = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const statements = source.match(/UPDATE subscribers[^`;]{0,1500}/g) || [];
    // Only what SET writes: a name or a number in WHERE is not a write.
    if (statements.some(text => WRITES.test(text.split(/\bWHERE\b/)[0]))) found.push(file);
  }
  assert.ok(found.includes('routes/admin/subscribers.js') && found.includes('lib/autoLinkAccounts.js'), 'the scan still sees the known writers');
  const alone = found.filter(file => !APART.has(file) && !/followClientIdentity|fillClientPhone/.test(fs.readFileSync(path.join(ROOT, file), 'utf8')));
  assert.deepEqual(alone, []);
});
