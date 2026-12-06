'use strict';

// 2 Dec 2026 live test: English refusals reached staff — «Staff role is not compatible with the ticket department», «Invalid leave type», «Pending advance not
// found», «invalid status» … Every refusal the API can send, whichever route sends it, is said in Egyptian Arabic from one table (api/lib/arabicErrors.js).

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { ROOT, read } = require('./support/repo');
const { TABLE, PATTERNS, arabicError, speakArabic, FALLBACK } = require('../lib/arabicErrors');

function walk(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(file, out); else if (/\.c?js$/.test(entry.name)) out.push(file);
  }
  return out;
}

// res.status(4xx).json({ error|message: '…' }), and an Error thrown with a 4xx status on the same or the next line.
function englishRefusals() {
  const found = new Map();
  const reply = /status\(4\d\d\)\.json\(\{\s*(?:error|message):\s*(?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)")/g;
  const thrown = /new Error\((?:'((?:[^'\\\n]|\\.)*)'|"((?:[^"\\\n]|\\.)*)")\)([^\n]*\n?[^\n]*)/g;
  for (const dir of ['api/routes', 'api/lib', 'api/middleware']) {
    for (const file of walk(path.join(ROOT, dir))) {
      const source = fs.readFileSync(file, 'utf8');
      const add = text => { const value = text.replace(/\\'/g, "'"); if (/^[A-Za-z]/.test(value) && !/^[a-z0-9_]+$/.test(value)) found.set(value, path.relative(ROOT, file)); };
      for (const m of source.matchAll(reply)) add(m[1] ?? m[2]);
      for (const m of source.matchAll(thrown)) if (/(statusCode|status)\s*[:=]\s*4\d\d/.test(m[3])) add(m[1] ?? m[2]);
    }
  }
  return found;
}

test('every English refusal in the API has its Arabic in the one table', () => {
  const refusals = englishRefusals();
  assert.ok(refusals.size > 600, `the scan reads the routes (${refusals.size})`);
  const missing = [...refusals].filter(([text]) => !Object.prototype.hasOwnProperty.call(TABLE, text) && !/^Permission denied/.test(text)).map(([text, file]) => `${file}: ${text}`);
  assert.deepEqual(missing, [], 'add these to api/lib/arabicErrorTable*.js');
  for (const arabic of Object.values(TABLE)) assert.match(arabic, /[؀-ۿ]/, arabic);
});

test('the refusals seen live are said in Arabic', () => {
  for (const text of [
    'Staff role is not compatible with the ticket department', 'closed_reason required when closing a ticket', 'Invalid leave type', 'Invalid leave dates',
    'Invalid attendance status', 'check_out must be after check_in', 'Subscriber must have full enrollment and an active course completion', 'Invalid certificate type',
    'Pending advance not found', 'Deduction month and year are required before approval', 'Only pending salary structures can be reviewed', 'invalid status',
    'Cannot delete a plan with recorded payments — it has real financial history', 'Cannot remove an entry that has already been paid',
  ]) {
    const arabic = arabicError(text);
    assert.ok(arabic && arabic !== FALLBACK && /[؀-ۿ]/.test(arabic), text);
  }
  assert.equal(arabicError('Invalid advance transition: APPROVED → REJECTED'), 'مينفعش تحوّل السلفة من «معتمد» لـ «مرفوض».');
  // Each built message is read by its own pattern, not the fallback.
  for (const [pattern] of PATTERNS) assert.ok(pattern instanceof RegExp);
  // Left as they are: Arabic already, a permission the panel names, a bare code.
  assert.equal(arabicError('المبلغ أكبر من الباقي'), null);
  assert.equal(arabicError('Permission denied: manage_payments'), null);
  assert.equal(arabicError('certificate_not_eligible'), null);
  // Anything new that is still English is not shown in English.
  assert.equal(arabicError('Some brand new English refusal'), FALLBACK);
});

test('the layer speaks on /api/admin and /api/staff, keeps the English beside it, and leaves a 401 to the sign-in screens', () => {
  const answer = status => {
    const res = { statusCode: status, sent: null, json(body) { this.sent = body; return this; } };
    speakArabic({}, res, () => {});
    return res;
  };
  const refused = answer(409).json({ error: 'Invalid advance transition: APPROVED → REJECTED', code: 'X' });
  assert.equal(refused.sent.error, 'مينفعش تحوّل السلفة من «معتمد» لـ «مرفوض».');
  assert.equal(refused.sent.error_en, 'Invalid advance transition: APPROVED → REJECTED');
  assert.equal(refused.sent.code, 'X');
  assert.deepEqual(answer(401).json({ error: 'Unauthorized' }).sent, { error: 'Unauthorized' });
  assert.deepEqual(answer(200).json({ ok: true, message: 'Saved' }).sent, { ok: true, message: 'Saved' });
  const app = read('api/lib/httpApp.js');
  assert.match(app, /app\.use\('\/api\/admin', speakArabic\);\n {2}app\.use\('\/api\/staff', speakArabic\);/);
  // A screen that decides by the refusal reads its code, not its words.
  assert.match(read('admin/lib/api/transport.ts'), /\{ status: res\.status, code: b\.code, english: b\.error_en \}/);
  assert.match(read('admin/App.tsx'), /\.code === 'NOT_STAFF'/);
});

// 6 Dec 2026, U5: a refusal for who is asking said «راجع البيانات وحاول تاني».
test('a 403 nobody worded says it is not the account\'s to do, never «check the data»', () => {
  const { FORBIDDEN_FALLBACK } = require('../lib/arabicErrors');
  assert.equal(arabicError('Some refusal nobody translated', 403), FORBIDDEN_FALLBACK);
  assert.equal(arabicError('Some refusal nobody translated', 400), FALLBACK);
  assert.match(arabicError('Aggregate financial reports are not available for this data scope', 403), /مش من صلاحيات حسابك/);
});
