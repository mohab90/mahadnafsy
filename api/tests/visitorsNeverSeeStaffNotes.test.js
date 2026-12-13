'use strict';
// 12 Dec 2026 QA report, item 51: the visitor's enquiry chat (GET /api/public/enquiry/:token) read every reply of the ticket,
// the staff's internal notes included, and showed them as the institute's answers. The subscriber's own ticket view already
// filtered them (is_internal=0). Every route a visitor or a client reaches that reads ticket replies leaves the internal ones out.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const ROUTES = path.join(__dirname, '..', 'routes');
const files = fs.readdirSync(ROUTES, { recursive: true }).filter(f => f.endsWith('.js')).map(f => path.join(ROUTES, f));

test('every public or client route that reads ticket replies leaves the staff\'s internal notes out', () => {
  let checked = 0;
  for (const file of files) {
    const src = fs.readFileSync(file, 'utf8');
    // each route from its declaration to the next one
    const parts = src.split(/(?=router\.(?:get|post|put|patch|delete)\()/);
    for (const part of parts) {
      const route = part.match(/^router\.\w+\(\s*['`]([^'`]+)/);
      if (!route || !/^\/api\/(public|me|my)\b/.test(route[1])) continue;
      for (const select of part.match(/SELECT[^;]*?FROM ticket_replies[^`']*/g) || []) {
        checked++;
        assert.match(select, /is_internal\s*=\s*0/, `${path.relative(ROUTES, file)} ${route[1]} reads ticket replies without is_internal=0`);
      }
    }
  }
  assert.ok(checked >= 2, `found ${checked} visitor/client reads of ticket replies`);
});
