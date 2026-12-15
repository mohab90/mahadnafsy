'use strict';

// Paymob settlements, recorded by themselves (16 Nov 2026, the owner): what Paymob pays out to the bank leaves the «Paymob» box and enters the bank box. It used to be a «سحب» of kind
// «تحويل لخزنة» typed by hand for every payout. Two sources feed the same recorder:
//   1. the API — the credentials already saved in the payment-gateway settings read Paymob's settlements, on a schedule (lib/backgroundScheduler.js) and on «اسحب دلوقتي»;
//   2. the file — the settlement/statement sheet Paymob's dashboard exports (CSV or XLSX, read on the screen into a table), shown as «هيتسجل / متسجل قبل كده» before anything is saved.
// A settlement is recorded as one transfer, Paymob → the bank box chosen in the settings, keyed by Paymob's own id (box_withdrawals.idempotency_key = `pmst-<id>`), so reading the same
// payout again — the schedule, the button and the file overlap — writes nothing. A settlement that fails (a closed period, a currency the bank box does not hold) is reported and
// left for the next read; it never stops the others.

const crypto = require('node:crypto');
const { pool } = require('./db');
const logger = require('./logger').child({ module: 'paymob-settlements' });
const { getTenantSetting, setTenantSetting } = require('./tenantSettings');
const { getPaymentGatewaySettings } = require('./saasSettings');
const { PAYMOB, loadBoxCatalog } = require('./boxCatalog');
const { applyAlias, loadBoxAliases } = require('./boxAliases');
const { withdraw } = require('./boxWithdrawals');
const { acquireBoxLock, releaseBoxLock } = require('./boxLock');
const { logFinancialAudit } = require('./finance');
const { cairoToday } = require('./dates');

const SETTINGS_KEY = 'sys_paymob_settlements';
const DEFAULT_SETTINGS = { bank_box: '', auto_pull: false, settlements_path: '/api/acceptance/settlements', last_pull_at: null, last_pull_status: null, last_pull_message: '', last_pull_recorded: 0 };
const DEFAULT_BASE = 'https://accept.paymob.com';
const KEY_PREFIX = 'pmst-';
const CURRENCIES = ['EGP', 'SAR', 'USD'];
const round2 = value => Math.round((Number(value) || 0) * 100) / 100;

async function getSettings(tenantId, db = pool) {
  const saved = await getTenantSetting(SETTINGS_KEY, { tenantId, fallback: DEFAULT_SETTINGS, db });
  return { ...DEFAULT_SETTINGS, ...(saved && typeof saved === 'object' ? saved : {}) };
}

async function saveSettings(tenantId, patch, db = pool) {
  const next = { ...(await getSettings(tenantId, db)), ...patch };
  await setTenantSetting(SETTINGS_KEY, next, { tenantId, db });
  return next;
}

// ── reading what Paymob gives (a sheet or an API answer) ──────────────────────────────────────────────────────────────────────────────────────────

const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';
const latinDigits = text => String(text ?? '').replace(/[٠-٩]/g, ch => String(ARABIC_DIGITS.indexOf(ch)));
const norm = text => latinDigits(text).toLowerCase().replace(/[\s_\-./()]+/g, ' ').trim();

// Header words, most specific first. «net» before «amount»: what reaches the bank is the net of Paymob's fees.
const FIELDS = {
  id: ['settlement id', 'settlement no', 'settlement number', 'settlement ref', 'payout id', 'transfer id', 'batch id', 'reference', 'ref', 'id', 'رقم التسوية', 'رقم التحويل', 'المرجع', 'مرجع'],
  net: ['net amount', 'net settlement', 'net settled', 'settled amount', 'net', 'payout amount', 'صافي المبلغ', 'صافي', 'المبلغ الصافي', 'المبلغ المحول', 'المبلغ المسوى'],
  amount: ['amount', 'total amount', 'settlement amount', 'المبلغ', 'قيمة التسوية', 'اجمالي المبلغ', 'إجمالي المبلغ'],
  // What the clients paid before Paymob took its share, and that share: the gap is Paymob's fee (the owner, 14 Dec 2026: «سجل اي مصاريف في الحسابات»).
  gross: ['gross amount', 'gross', 'gross settlement', 'المبلغ الإجمالي', 'الإجمالي', 'الاجمالي'],
  fee: ['fees', 'fee', 'total fees', 'total fee', 'paymob fees', 'processing fees', 'commission', 'commissions', 'عمولة', 'العمولة', 'عمولات', 'العمولات', 'رسوم', 'الرسوم'],
  date: ['settlement date', 'settled at', 'settled on', 'payout date', 'transfer date', 'paid at', 'value date', 'date', 'created at', 'تاريخ التسوية', 'تاريخ التحويل', 'التاريخ'],
  currency: ['currency', 'ccy', 'العملة'],
  status: ['status', 'settlement status', 'الحالة'],
};
// A row that is not (yet) money in the bank: skipped, and said so.
const NOT_SETTLED = /pending|process|hold|fail|reject|cancel|void|refund|معلق|قيد|مرفوض|فشل|ملغ/i;
const SETTLED = /settl|paid|complet|success|transferred|done|تم|مسو|محول|ناجح|مكتمل/i;

function mapHeader(headers) {
  const normalized = headers.map(norm);
  const index = {};
  for (const [field, words] of Object.entries(FIELDS)) {
    for (const word of words) {
      const at = normalized.findIndex(header => header === norm(word));
      if (at >= 0) { index[field] = at; break; }
    }
  }
  // A looser second look for the two that matter: any header that CONTAINS the word.
  if (index.date === undefined) { const at = normalized.findIndex(header => /date|تاريخ/.test(header)); if (at >= 0) index.date = at; }
  if (index.net === undefined && index.amount === undefined) { const at = normalized.findIndex(header => /net|صافي|amount|مبلغ/.test(header)); if (at >= 0) index.amount = at; }
  if (index.id === undefined) { const at = normalized.findIndex(header => /settlement|payout|batch|تسوية|مرجع/.test(header)); if (at >= 0) index.id = at; }
  return index;
}

function parseAmount(raw) {
  if (typeof raw === 'number') return Number.isFinite(raw) ? round2(raw) : null;
  const text = latinDigits(raw).replace(/[٬,]/g, '').replace(/٫/g, '.').replace(/[^\d.\-()]/g, '');
  if (!text) return null;
  const negative = /^\(.*\)$/.test(text) || text.startsWith('-');
  const value = parseFloat(text.replace(/[()\-]/g, ''));
  return Number.isFinite(value) ? round2(negative ? -value : value) : null;
}

function parseDate(raw) {
  if (raw instanceof Date && !Number.isNaN(raw.getTime())) return raw.toISOString().slice(0, 10);
  if (typeof raw === 'number' && raw > 20000 && raw < 80000) return new Date(Math.round((raw - 25569) * 86400000)).toISOString().slice(0, 10); // an Excel serial
  const text = latinDigits(raw).trim();
  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (match) return `${match[1]}-${match[2].padStart(2, '0')}-${match[3].padStart(2, '0')}`;
  match = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})/); // Paymob's sheets are day first
  if (match) return `${match[3]}-${match[2].padStart(2, '0')}-${match[1].padStart(2, '0')}`;
  return null;
}

/** Paymob's id as a key the withdrawals table accepts (idempotency.js: 8–64 of A-Za-z0-9_-). */
function keyOfSettlement(id, prefix = KEY_PREFIX) {
  const clean = String(id).trim().replace(/[^A-Za-z0-9_-]+/g, '_');
  const key = `${prefix}${clean}`;
  return key.length <= 64 ? key : `${prefix}${crypto.createHash('sha256').update(String(id)).digest('hex').slice(0, 40)}`;
}
const FEE_PREFIX = 'pmfee-';
/** The expense account Paymob's fees go to, made in the chart on first use (beside 5870 «عمولات تحويل وسحب»). */
const FEE_ACCOUNT = { code: '5875', name: 'عمولات Paymob' };
async function ensureFeeAccount(db, tenantId) {
  await db.query(
    `INSERT INTO tenant_chart_of_accounts (tenant_id, code, name, type, is_active) VALUES (?,?,?, 'expense', 1)
     ON DUPLICATE KEY UPDATE is_active = 1`, [tenantId, FEE_ACCOUNT.code, FEE_ACCOUNT.name]);
  return FEE_ACCOUNT.code;
}

/**
 * A table (the sheet's rows, headers first, found within the first rows) → { settlements: [{ id, date, amount, currency, note }], skipped: [{ line, reason }] }.
 * A row without an id of its own is identified by its date and amount, so the same sheet read twice still writes once.
 */
function parseSettlementTable(table) {
  const rows = Array.isArray(table) ? table.filter(row => Array.isArray(row) && row.some(cell => String(cell ?? '').trim() !== '')) : [];
  let headerAt = -1; let index = {};
  for (let i = 0; i < Math.min(rows.length, 15); i += 1) {
    const found = mapHeader(rows[i].map(cell => String(cell ?? '')));
    if (found.date !== undefined && (found.net !== undefined || found.amount !== undefined)) { headerAt = i; index = found; break; }
  }
  if (headerAt < 0) return { settlements: [], skipped: [], error: 'مش لاقي أعمدة التاريخ والمبلغ في الملف — اتأكد إنه كشف التسويات اللي بينزّل من Paymob.' };
  const settlements = []; const skipped = []; const seen = new Set();
  rows.slice(headerAt + 1).forEach((row, offset) => {
    const line = headerAt + offset + 2;
    const cell = field => (index[field] === undefined ? '' : row[index[field]]);
    const status = String(cell('status') ?? '').trim();
    if (status && NOT_SETTLED.test(status) && !SETTLED.test(status)) { skipped.push({ line, reason: `الحالة «${status}» — لسه مش اتسوّت` }); return; }
    const hasNet = index.net !== undefined && String(cell('net') ?? '').trim() !== '';
    const amount = parseAmount(hasNet ? cell('net') : cell('amount'));
    // Paymob's fee on this payout: its own column, else what the clients paid less what reached the bank.
    const typedFee = parseAmount(cell('fee'));
    const gross = parseAmount(index.gross !== undefined ? cell('gross') : hasNet ? cell('amount') : '');
    const fee = typedFee > 0 ? round2(typedFee) : hasNet && gross > amount ? round2(gross - amount) : 0;
    const date = parseDate(cell('date'));
    if (!(amount > 0)) { skipped.push({ line, reason: 'المبلغ مش رقم موجب' }); return; }
    if (!date) { skipped.push({ line, reason: 'التاريخ مش مفهوم' }); return; }
    const currency = String(cell('currency') || 'EGP').trim().toUpperCase().slice(0, 3);
    if (!CURRENCIES.includes(currency)) { skipped.push({ line, reason: `عملة مش مدعومة (${currency})` }); return; }
    const own = String(cell('id') ?? '').trim();
    const id = own || `${date}-${amount}-${currency}`;
    if (seen.has(id)) { skipped.push({ line, reason: 'نفس رقم التسوية متكرر في الملف' }); return; }
    seen.add(id);
    settlements.push({ id, date, amount, currency, ...(fee > 0 ? { fee } : {}), note: own ? '' : 'من غير رقم تسوية — اتحدّدت بالتاريخ والمبلغ' });
  });
  return { settlements, skipped };
}

/** An API answer — {results|settlements|data|payouts: [...]} or a bare list of objects — through the same reader. */
function parseSettlementPayload(payload) {
  const list = Array.isArray(payload) ? payload : ['results', 'settlements', 'payouts', 'data', 'items'].map(key => payload?.[key]).find(Array.isArray) || [];
  const objects = list.filter(item => item && typeof item === 'object');
  if (!objects.length) return { settlements: [], skipped: [] };
  // Amounts in Paymob's own API come as «…_cents».
  const flat = objects.map(item => {
    const out = {};
    for (const [key, value] of Object.entries(item)) {
      const cents = /_cents$/.test(key);
      out[key.replace(/_cents$/, '')] = cents && Number.isFinite(Number(value)) ? Number(value) / 100 : value;
    }
    return out;
  });
  const headers = [...new Set(flat.flatMap(item => Object.keys(item)))];
  return parseSettlementTable([headers, ...flat.map(item => headers.map(header => item[header] ?? ''))]);
}

// ── Paymob's API ─────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

async function paymobJson(fetchImpl, url, options = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20000);
  try {
    const response = await fetchImpl(url, { ...options, signal: controller.signal });
    const text = await response.text();
    let json = null; try { json = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
    if (!response.ok) throw Object.assign(new Error(`Paymob HTTP ${response.status}`), { httpStatus: response.status });
    return json;
  } finally { clearTimeout(timer); }
}

/**
 * Read the settlements Paymob lists for this account. Resolves { settlements, skipped } or throws an Error with an Arabic message for the screen.
 * `fetchImpl` is injectable for tests; nothing here is ever sent but the account's own API key.
 */
async function fetchSettlementsFromApi(tenantId, { fetchImpl = fetch, settings = null } = {}) {
  const gateway = await getPaymentGatewaySettings(tenantId);
  const apiKey = String(gateway?.paymob?.api_key || '').trim();
  if (!apiKey) throw new Error('مفتاح Paymob (API key) مش متسجل في إعدادات الدفع — ارفع كشف التسويات بدل السحب الأوتوماتيك.');
  const config = settings || await getSettings(tenantId);
  const path = String(config.settlements_path || DEFAULT_SETTINGS.settlements_path);
  if (!/^\/[A-Za-z0-9_\-./]*$/.test(path)) throw new Error('مسار التسويات في الإعدادات مش صحيح');
  let token;
  try {
    const auth = await paymobJson(fetchImpl, `${DEFAULT_BASE}/api/auth/tokens`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ api_key: apiKey }) });
    token = auth?.token;
  } catch (error) {
    throw new Error(error.httpStatus ? `Paymob رفض المفتاح (${error.httpStatus}) — اتأكد من الـAPI key في إعدادات الدفع.` : 'مقدرتش أوصل لـPaymob دلوقتي — جرّب تاني بعد شوية أو ارفع الكشف.');
  }
  if (!token) throw new Error('Paymob مردّش بتوكن — اتأكد من الـAPI key.');
  const found = []; const skipped = [];
  try {
    for (let page = 1; page <= 20; page += 1) {
      const body = await paymobJson(fetchImpl, `${DEFAULT_BASE}${path}?page=${page}`, { headers: { Authorization: `Bearer ${token}` } });
      const parsed = parseSettlementPayload(body);
      found.push(...parsed.settlements); skipped.push(...parsed.skipped);
      if (!body?.next || !parsed.settlements.length) break;
    }
  } catch (error) {
    throw new Error(error.httpStatus === 404 || error.httpStatus === 403
      ? `حساب Paymob ده مبيسمحش بقراءة التسويات بالـAPI (${error.httpStatus}) — ارفع كشف التسويات (CSV/Excel) من لوحة Paymob.`
      : 'مقدرتش أقرا التسويات من Paymob دلوقتي — جرّب تاني أو ارفع الكشف.');
  }
  return { settlements: found, skipped };
}

// ── recording ──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────

async function resolveBankBox(db, tenantId, settings) {
  const aliases = await loadBoxAliases(db, tenantId);
  const bank = applyAlias(String(settings.bank_box || '').trim(), aliases);
  if (!bank) throw Object.assign(new Error('حدد الخزنة اللي بتستلم تسويات Paymob (البنك) الأول'), { statusCode: 400, code: 'PAYMOB_BANK_BOX' });
  if (bank === PAYMOB) throw Object.assign(new Error('خزنة البنك لازم تكون غير خزنة Paymob'), { statusCode: 400, code: 'PAYMOB_BANK_BOX' });
  const catalog = await loadBoxCatalog(db, tenantId);
  if (catalog.active && !catalog.entries.some(entry => entry.key === bank)) throw Object.assign(new Error('خزنة البنك مش في قائمة الخزن — اختارها تاني'), { statusCode: 400, code: 'PAYMOB_BANK_BOX' });
  return bank;
}

/** What recording these would do, with nothing written: each one «new», «already» (recorded earlier) or «blocked» with the reason. */
async function previewSettlements(tenantId, settlements, { db = pool } = {}) {
  const keys = settlements.map(item => keyOfSettlement(item.id));
  const known = new Map();
  if (keys.length) {
    const [rows] = await db.query('SELECT idempotency_key, withdrawn_on, amount, voided_at FROM box_withdrawals WHERE tenant_id = ? AND idempotency_key IN (?)', [tenantId, keys]);
    for (const row of rows) known.set(row.idempotency_key, row);
  }
  return settlements.map(item => {
    const earlier = known.get(keyOfSettlement(item.id));
    return { ...item, state: earlier ? 'already' : 'new', ...(earlier?.voided_at ? { note: 'اتسجلت قبل كده واتلغت — مش هتتسجل تاني' } : {}) };
  });
}

/**
 * Record each «new» settlement as a transfer Paymob → the bank box. One transaction per settlement under the institute's box lock, so one failing leaves the rest.
 * Resolves { recorded, already, failed: [{ id, reason }] }.
 */
async function recordSettlements(tenantId, settlements, { actor = 'Paymob', today = cairoToday(), db = pool, settings = null } = {}) {
  const config = settings || await getSettings(tenantId, db);
  const bank = await resolveBankBox(db, tenantId, config);
  const result = { recorded: 0, already: 0, failed: [] };
  for (const item of settlements) {
    const conn = await db.getConnection();
    let lock = null;
    try {
      lock = await acquireBoxLock(conn, tenantId);
      if (!lock) { result.failed.push({ id: item.id, reason: 'في تعديل تاني على الخزائن شغال — هيتسجل في القراءة الجاية' }); continue; }
      await conn.beginTransaction();
      const done = await withdraw(conn, {
        tenantId, actor, today,
        input: {
          method: PAYMOB, currency: item.currency, amount: item.amount, kind: 'transfer', toMethod: bank, date: item.date, force: true, forceReason: 'تسوية بتقرير Paymob نفسه', idempotencyKey: keyOfSettlement(item.id),
          note: `تسوية Paymob ${/^\d{4}-\d{2}-\d{2}-/.test(item.id) ? '' : `#${item.id}`}`.trim(),
        },
      });
      if (done.repeated) { await conn.rollback(); result.already += 1; continue; }
      await logFinancialAudit({ entityType: 'cash_box', entityId: PAYMOB, action: 'paymob_settlement', oldData: { balance: done.before }, newData: { balance: done.after, settlement: item.id, to: bank }, amount: -item.amount, actor, tenantId, db: conn, strict: true });
      // Paymob's fee never reaches the bank: it leaves the Paymob box as an expense, or the box keeps money that is not there.
      if (Number(item.fee) > 0) {
        const fee = await withdraw(conn, {
          tenantId, actor, today,
          input: {
            method: PAYMOB, currency: item.currency, amount: round2(item.fee), kind: 'expense', accountCode: await ensureFeeAccount(conn, tenantId), date: item.date, force: true, forceReason: 'عمولة بتقرير Paymob نفسه',
            idempotencyKey: keyOfSettlement(item.id, FEE_PREFIX), note: `عمولة Paymob على التسوية ${/^\d{4}-\d{2}-\d{2}-/.test(item.id) ? '' : `#${item.id}`}`.trim(),
          },
        });
        if (!fee.repeated) result.fees = round2((result.fees || 0) + Number(item.fee));
      }
      await conn.commit();
      result.recorded += 1;
    } catch (error) {
      await conn.rollback().catch(() => {});
      result.failed.push({ id: item.id, reason: error.statusCode && error.statusCode < 500 ? error.message : 'حصلت مشكلة في تسجيلها' });
      if (!error.statusCode || error.statusCode >= 500) logger.error('[paymob settlement]', { id: item.id, error: error.message });
    } finally {
      await releaseBoxLock(conn, lock);
      conn.release();
    }
  }
  return result;
}

/** Read Paymob's settlements by API and record the new ones; remembers how it went in the settings. Never throws: the answer says what happened. */
async function pullFromPaymob(tenantId, { fetchImpl, actor = 'Paymob', today, db = pool } = {}) {
  const settings = await getSettings(tenantId, db);
  const remember = patch => saveSettings(tenantId, { last_pull_at: new Date().toISOString(), ...patch }, db).catch(() => {});
  try {
    await resolveBankBox(db, tenantId, settings);
    const { settlements, skipped } = await fetchSettlementsFromApi(tenantId, { fetchImpl, settings });
    const result = await recordSettlements(tenantId, settlements, { actor, today, db, settings });
    await remember({ last_pull_status: result.failed.length ? 'partial' : 'ok', last_pull_message: `${result.recorded} اتسجلت · ${result.already} متسجلة قبل كده${result.failed.length ? ` · ${result.failed.length} فشلت` : ''}`, last_pull_recorded: result.recorded });
    return { ok: true, read: settlements.length, skipped, ...result };
  } catch (error) {
    await remember({ last_pull_status: 'error', last_pull_message: error.message, last_pull_recorded: 0 });
    return { ok: false, error: error.message, code: error.code || null, recorded: 0, already: 0, failed: [] };
  }
}

/** The settlements recorded so far, newest first (for the screen's list). */
async function listRecorded(tenantId, { limit = 30, db = pool } = {}) {
  const [rows] = await db.query(
    `SELECT id, method, to_method, currency, amount, withdrawn_on, note, actor, voided_at, idempotency_key FROM box_withdrawals
      WHERE tenant_id = ? AND kind = 'transfer' AND idempotency_key LIKE ? ORDER BY withdrawn_on DESC, created_at DESC LIMIT ?`,
    [tenantId, `${KEY_PREFIX}%`, Math.min(Math.max(Number(limit) || 30, 1), 200)]);
  return rows.map(row => ({ id: row.id, date: row.withdrawn_on instanceof Date ? row.withdrawn_on.toISOString().slice(0, 10) : String(row.withdrawn_on).slice(0, 10), amount: Number(row.amount), currency: row.currency, to: row.to_method, note: row.note, voided: Boolean(row.voided_at) }));
}

module.exports = { DEFAULT_SETTINGS, FEE_ACCOUNT, KEY_PREFIX, fetchSettlementsFromApi, getSettings, keyOfSettlement, listRecorded, parseSettlementPayload, parseSettlementTable, previewSettlements, pullFromPaymob, recordSettlements, saveSettings };
