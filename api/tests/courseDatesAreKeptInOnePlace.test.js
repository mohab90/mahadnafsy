'use strict';
/**
 * 13 Dec 2026, the owner: «ليه الحفظ في الاتنين خليه مكان واحد فقط» — a client's course dates are kept once, in client_course_dates (lib/certificateData.js setItemDates),
 * whichever screen types them: the payment dialog, the certificates desk, the client's page or the Dokki branch's request. No code path writes a second copy on a
 * certificate request or on a printed certificate.
 */
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const sources = [];
for (const dir of ['lib', 'routes', 'tools', 'jobs']) {
  const walk = folder => {
    if (!fs.existsSync(folder)) return;
    for (const entry of fs.readdirSync(folder, { withFileTypes: true })) {
      const full = path.join(folder, entry.name);
      if (entry.isDirectory()) walk(full);
      else if (/\.(c?js|mjs)$/.test(entry.name)) sources.push([path.relative(root, full), fs.readFileSync(full, 'utf8')]);
    }
  };
  walk(path.join(root, dir));
}

test('no code writes the course dates beside the one place they are kept', () => {
  const copies = [];
  for (const [file, text] of sources) {
    for (const statement of text.match(/(INSERT\s+INTO|UPDATE)\s+(certificate_requests|course_completions|enrollments)\b[\s\S]*?(`|');/gi) || []) {
      if (/\b(course_start_date|course_end_date|cert_start_date|cert_end_date)\b/.test(statement)) copies.push(`${file}: ${statement.slice(0, 80)}`);
    }
  }
  assert.deepEqual(copies, []);
});

test('every screen that types the dates writes them through setItemDates, and the Dokki branch\'s request is one of them', () => {
  const dokki = sources.find(([file]) => file === path.join('lib', 'dokkiCertificateRequests.js'))[1];
  assert.match(dokki, /setItemDates\(db, \{ tenantId, subscriberId, itemId: client\.trackId \|\| round\.course_id/);
  const desk = sources.find(([file]) => file === path.join('routes', 'certificates.js'))[1];
  assert.match(desk, /itemId: track \|\| courseId \|\| requestId/, 'a request tied to no course keeps its dates under itself, as the lists read them');
  assert.doesNotMatch(desk, /request\.course_start_date/, 'the hold until the course starts reads the one place too');
});
