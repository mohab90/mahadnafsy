'use strict';

// «الخزائن»: each payment box's CURRENT BALANCE — what is in it now — kept apart from what came in today or yesterday
// (25 Oct 2026). «كل وسيلة دفع وفيها كام … رصيد حالي غير دخل اليوم … ونقدر نصفّر العداد ونعدّل الرصيد العام».
//
// A box's balance is its opening amount plus every paid payment that came into it after its baseline (refunds are negative
// rows in the box they left from, so they net). With no baseline yet the balance counts every payment ever made to it.
//   «تصفير»          takes the box to 0 from now: the opening goes to 0 and the baseline to this moment — what was in it
//                    is written to the history as the amount taken out.
//   «تعديل الرصيد»   sets the box to a number the desk counted: the opening absorbs the difference.
//   «الرصيد العام»   is the sum of the boxes in a currency plus a general adjustment (the box named GENERAL below); setting it
//                    moves only that adjustment, so no single box is rewritten to make a total come out.
// Every change is a row in box_balance_events with the balance before and after, who and why. The payments themselves are
// never touched. Boxes are the institute's: a branch's own view has no balances.

const { uuidv4 } = require('./id');
const { canonicalChannel } = require('./paymentChannels');
const { applyAlias, loadBoxAliases, registerAlias } = require('./boxAliases');
const { CATCH_ALL, currencyOfName, keyOf, loadBoxCatalog } = require('./boxCatalog');

const GENERAL = '__general__';
const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
const fail = (message, code, statusCode = 400) => Object.assign(new Error(message), { statusCode, code });

const PAID = "(p.status = 'paid' OR p.status IS NULL)";

/**
 * What is in a box beyond its opening, by (box, currency): the paid payments merged from their raw spellings and read through the box aliases,
 * less what was withdrawn from it and the expenses recorded against it, and plus what was transferred in (lib/boxWithdrawals.js). `since` limits all of it
 * to what was entered after it.
 */
async function sumsByBox(db, { tenantId, since = null, catalog = null }) {
  const boxes = catalog || await loadBoxCatalog(db, tenantId);
  const [rows] = await db.query(
    `SELECT p.payment_method AS method, p.currency, SUM(p.amount) AS total
       FROM payments p
      WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND ${PAID}${since ? ' AND p.created_at > ?' : ''}
      GROUP BY p.payment_method, p.currency`,
    since ? [tenantId, since] : [tenantId]);
  const sums = new Map();
  for (const row of rows) {
    const key = keyOf(row.method, row.currency, boxes);
    sums.set(key, round2((sums.get(key) || 0) + Number(row.total)));
  }
  // A payment refunded in full is flipped to «refunded», so it drops out of the sums above. Made after the baseline that is right (it came in and went out). Made
  // before it, the opening already holds it, so what went back after the baseline (the refund's entry in the journal) is taken out here.
  if (since) {
    const [givenBack] = await db.query(
      `SELECT p.payment_method AS method, p.currency, SUM(p.amount) AS total FROM payments p
        WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.status = 'refunded' AND p.created_at <= ?
          AND EXISTS (SELECT 1 FROM journal_entries je WHERE je.tenant_id = p.tenant_id AND je.ref_type = 'refund' AND je.ref_id = p.id AND je.created_at > ?)
        GROUP BY p.payment_method, p.currency`, [tenantId, since, since]);
    for (const row of givenBack) {
      const key = keyOf(row.method, row.currency, boxes);
      sums.set(key, round2((sums.get(key) || 0) - Number(row.total)));
    }
  }
  const [taken] = await db.query(
    `SELECT method, to_method, currency, kind, SUM(amount) AS total FROM box_withdrawals
      WHERE tenant_id = ? AND voided_at IS NULL${since ? ' AND created_at > ?' : ''}
      GROUP BY method, to_method, currency, kind`,
    since ? [tenantId, since] : [tenantId]);
  for (const row of taken) {
    const out = keyOf(row.method, row.currency, boxes, { stored: true });
    sums.set(out, round2((sums.get(out) || 0) - Number(row.total)));
    if (row.kind === 'transfer' && row.to_method) {
      const into = keyOf(row.to_method, row.currency, boxes, { stored: true });
      sums.set(into, round2((sums.get(into) || 0) + Number(row.total)));
    }
  }
  // An expense leaves the box it was recorded against (expenses.box_method); a deleted one has already given it back.
  const [spent] = await db.query(
    `SELECT box_method AS method, currency, SUM(amount) AS total FROM expenses
      WHERE tenant_id = ? AND deleted_at IS NULL AND box_method IS NOT NULL AND box_method <> ''${since ? ' AND created_at > ?' : ''}
      GROUP BY box_method, currency`,
    since ? [tenantId, since] : [tenantId]);
  for (const row of spent) {
    const key = keyOf(row.method, row.currency, boxes);
    sums.set(key, round2((sums.get(key) || 0) - Number(row.total)));
  }
  return sums;
}

/**
 * Every box's current balance: Map `${box}|${currency}` → { balance, opening, since }.
 * Boxes that have payments, boxes that have been reset or adjusted, and the general adjustment.
 */
async function currentBalances(db, { tenantId, lock = false, catalog: loaded = null }) {
  const [stored] = await db.query(
    `SELECT method, currency, opening_amount, baseline_at FROM box_balances WHERE tenant_id = ?${lock ? ' FOR UPDATE' : ''}`, [tenantId]);
  const catalog = loaded || await loadBoxCatalog(db, tenantId);
  // An opening typed under an old spelling (or in the wrong currency) is read in the box it belongs to; two that land together add up, the later baseline wins.
  const baselines = new Map();
  for (const row of stored) {
    const key = row.method === GENERAL ? `${GENERAL}|${row.currency}` : keyOf(row.method, row.currency, catalog, { stored: true });
    const seen = baselines.get(key);
    if (!seen) { baselines.set(key, { ...row }); continue; }
    const later = row.baseline_at && (!seen.baseline_at || new Date(row.baseline_at) > new Date(seen.baseline_at)) ? row.baseline_at : seen.baseline_at;
    baselines.set(key, { ...seen, opening_amount: round2(Number(seen.opening_amount) + Number(row.opening_amount)), baseline_at: later });
  }
  const everything = await sumsByBox(db, { tenantId, catalog });
  // A box with a baseline counts only what came in after it: one grouped query per distinct baseline.
  const sinceCache = new Map();
  const balances = new Map();
  const keys = new Set([...everything.keys(), ...baselines.keys()]);
  for (const key of keys) {
    const base = baselines.get(key);
    let sums = everything;
    if (base?.baseline_at) {
      const stamp = new Date(base.baseline_at).getTime();
      if (!sinceCache.has(stamp)) sinceCache.set(stamp, await sumsByBox(db, { tenantId, since: base.baseline_at, catalog }));
      sums = sinceCache.get(stamp);
    }
    const opening = round2(base?.opening_amount);
    balances.set(key, { balance: round2(opening + (key.startsWith(`${GENERAL}|`) ? 0 : (sums.get(key) || 0))), opening, since: base?.baseline_at || null });
  }
  return balances;
}

/**
 * The boxes the institute listed in الإعدادات ← وسائل الدفع (content['finance.payment_methods']), named as the boxes screen names them. They are boxes
 * whether or not money ever came into them: «في كذا خزنه مش ظاهره زي احمد السعودية» — the screen only knew the boxes with a payment in the last 30
 * days or a balance, so a box at zero vanished. The list carries no currency; one with none on record is shown in the one its name says.
 */
async function configuredBoxes(db, tenantId) {
  const { getTenantSetting } = require('./tenantSettings');
  const content = await getTenantSetting('content', { tenantId, fallback: {}, db }).catch(() => ({}));
  const names = await loadBoxAliases(db, tenantId);
  const listed = String(content?.['finance.payment_methods'] || '').split('||').map(name => name.trim()).filter(Boolean);
  return [...new Set(listed.map(name => applyAlias(canonicalChannel(name), names)))];
}

/**
 * THE list of boxes, for every screen that shows or offers one (the boxes report, the expense form's picker, the withdrawal's target): one row per box and currency,
 * { method, currency, balance, listed, unlisted }, from three sources and nothing else —
 *   - every box in the settings list, at zero if no money ever moved in it (listed: true);
 *   - every box that holds a balance or has been reset or adjusted (it is on the list, or it is «أخرى»);
 *   - «أخرى» in pounds whenever the list is in use, so money that belongs to no listed box has somewhere to show.
 * «أخرى» is what a box that was removed from the settings is read as (lib/boxCatalog.js), so its balance is still on the screen: it carries unlisted: true. The currency of a
 * row is the box's own — a box is never shown in the currency of another's movements.
 * @returns {Promise<{ boxes: object[], catalog: object, balances: Map }>} `balances` is currentBalances', for the totals and the general adjustment.
 */
async function listBoxes(db, { tenantId, catalog: loaded = null }) {
  const catalog = loaded || await loadBoxCatalog(db, tenantId);
  const balances = await currentBalances(db, { tenantId, catalog });
  const boxes = new Map();
  const put = (method, currency, balance, listed) => {
    const key = `${method}|${currency}`;
    if (!boxes.has(key)) boxes.set(key, { method, currency, balance: 0, listed, unlisted: method === CATCH_ALL });
    if (balance !== null) boxes.get(key).balance = balance;
  };
  for (const [key, value] of balances) {
    if (key.startsWith(`${GENERAL}|`)) continue;
    const cut = key.lastIndexOf('|');
    put(key.slice(0, cut), key.slice(cut + 1), value.balance, false);
  }
  for (const entry of catalog.entries) put(entry.key, entry.currency, null, true);
  if (catalog.active) put(CATCH_ALL, 'EGP', null, false);
  for (const box of boxes.values()) if (catalog.entries.some(entry => entry.key === box.method && entry.currency === box.currency)) box.listed = true;
  return { boxes: [...boxes.values()], catalog, balances };
}

const totalOf = (balances, currency) => round2([...balances].filter(([key]) => key.endsWith(`|${currency}`)).reduce((sum, [, value]) => sum + value.balance, 0));

/**
 * An expense takes its amount out of a box (15 Nov 2026): refused as a withdrawal is when the box holds less, unless the desk confirms (`force`). `giveBack` is what an
 * expense being edited already took from this same box. Runs inside the caller's transaction, with the tenant's box lock held, and reads the balances locked.
 */
async function assertBoxCovers(db, { tenantId, method, currency, amount, giveBack = 0, force = false }) {
  const catalog = await loadBoxCatalog(db, tenantId);
  const balances = await currentBalances(db, { tenantId, lock: true, catalog });
  const held = round2((balances.get(keyOf(method, currency, catalog))?.balance ?? 0) + giveBack);
  if (amount > held + 0.001 && !force) {
    throw Object.assign(new Error(`الرصيد (${held}) أقل من المبلغ. لو الرصيد غلط عدّله الأول، أو أكّد المصروف.`), { status: 409, statusCode: 409, code: 'BOX_INSUFFICIENT' });
  }
  return held;
}

async function logEvent(db, { tenantId, method, currency, kind, before, after, note, actor }) {
  await db.query(
    `INSERT INTO box_balance_events (id, tenant_id, method, currency, kind, balance_before, balance_after, note, actor)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [uuidv4(), tenantId, method, currency, kind, before, after, String(note || '').trim().slice(0, 500) || null, actor ? String(actor).slice(0, 255) : null]);
}

/**
 * «دمج»: one box is another's under a different name. The name is read through box_aliases from now on, the merged box's own opening row is removed, and
 * the surviving box is set to the SUM of the two balances as they were — nothing is lost or invented by merging. Every currency either box has is done.
 */
async function mergeBoxes(db, { tenantId, from, into, note = '', actor = null }) {
  const source = String(from || '').trim();
  const target = String(into || '').trim();
  const before = await currentBalances(db, { tenantId, lock: true });
  const survivor = await registerAlias(db, { tenantId, from: source, into: target, actor });
  const currencies = [...new Set([...before.keys()].filter(key => key.startsWith(`${source}|`) || key.startsWith(`${survivor}|`)).map(key => key.slice(key.lastIndexOf('|') + 1)))];
  await db.query('DELETE FROM box_balances WHERE tenant_id = ? AND method = ?', [tenantId, source]);
  const after = await currentBalances(db, { tenantId, lock: true });
  const moved = [];
  for (const currency of currencies) {
    const want = round2((before.get(`${source}|${currency}`)?.balance || 0) + (before.get(`${survivor}|${currency}`)?.balance || 0));
    const current = after.get(`${survivor}|${currency}`) || { balance: 0, opening: 0 };
    if (Math.abs(current.balance - want) > 0.004) {
      await writeBox(db, { tenantId, method: survivor, currency, opening: round2(current.opening + want - current.balance), baselineNow: false, actor });
    }
    await logEvent(db, { tenantId, method: `${source} ← دُمجت في ${survivor}`.slice(0, 191), currency, kind: 'merge', before: want, after: want, note, actor });
    moved.push({ currency, balance: want });
  }
  return { into: survivor, balances: moved };
}

const cleanCurrency = value => {
  const currency = String(value || 'EGP').toUpperCase();
  if (!['EGP', 'SAR', 'USD'].includes(currency)) throw fail('العملة لازم تكون EGP أو SAR أو USD', 'BOX_CURRENCY');
  return currency;
};

/** Writes one box's opening and baseline (creating its row). */
async function writeBox(db, { tenantId, method, currency, opening, baselineNow, actor }) {
  await db.query(
    `INSERT INTO box_balances (tenant_id, method, currency, opening_amount, baseline_at, updated_by)
     VALUES (?,?,?,?, ${baselineNow ? 'NOW()' : 'NULL'}, ?)
     ON DUPLICATE KEY UPDATE opening_amount=VALUES(opening_amount), ${baselineNow ? 'baseline_at=NOW(),' : ''} updated_by=VALUES(updated_by)`,
    [tenantId, method, currency, opening, actor ? String(actor).slice(0, 255) : null]);
}

/** «تصفير»: the box starts again from 0, from this moment. */
async function resetBox(db, { tenantId, method, currency, note = '', actor = null }) {
  const cur = cleanCurrency(currency);
  const box = String(method || '').trim();
  if (!box) throw fail('اختار الخزنة', 'BOX_REQUIRED');
  const balances = await currentBalances(db, { tenantId, lock: true });
  const before = balances.get(`${box}|${cur}`)?.balance ?? 0;
  await writeBox(db, { tenantId, method: box, currency: cur, opening: 0, baselineNow: true, actor });
  await logEvent(db, { tenantId, method: box, currency: cur, kind: 'reset', before, after: 0, note, actor });
  return { before, after: 0 };
}

/** «تعديل الرصيد»: the box is set to the amount counted. */
async function setBoxBalance(db, { tenantId, method, currency, amount, note = '', actor = null }) {
  const cur = cleanCurrency(currency);
  const box = String(method || '').trim();
  const target = round2(amount);
  if (!box) throw fail('اختار الخزنة', 'BOX_REQUIRED');
  if (!Number.isFinite(Number(amount)) || Math.abs(target) > 1e11) throw fail('اكتب رصيد صحيح', 'BOX_AMOUNT');
  const balances = await currentBalances(db, { tenantId, lock: true });
  const current = balances.get(`${box}|${cur}`) || { balance: 0, opening: 0 };
  await writeBox(db, { tenantId, method: box, currency: cur, opening: round2(current.opening + target - current.balance), baselineNow: false, actor });
  await logEvent(db, { tenantId, method: box, currency: cur, kind: 'set_balance', before: current.balance, after: target, note, actor });
  return { before: current.balance, after: target };
}

/** «تعديل الرصيد العام»: the total in a currency is set; only the general adjustment moves. */
async function setTotalBalance(db, { tenantId, currency, amount, note = '', actor = null }) {
  const cur = cleanCurrency(currency);
  const target = round2(amount);
  if (!Number.isFinite(Number(amount)) || Math.abs(target) > 1e11) throw fail('اكتب رصيد صحيح', 'BOX_AMOUNT');
  const balances = await currentBalances(db, { tenantId, lock: true });
  const total = totalOf(balances, cur);
  const general = balances.get(`${GENERAL}|${cur}`) || { opening: 0 };
  await writeBox(db, { tenantId, method: GENERAL, currency: cur, opening: round2(general.opening + target - total), baselineNow: false, actor });
  await logEvent(db, { tenantId, method: GENERAL, currency: cur, kind: 'set_total', before: total, after: target, note, actor });
  return { before: total, after: target };
}

/** «تصفير الكل»: every box in the currency, and the general adjustment, start again from 0. */
async function resetAll(db, { tenantId, currency, note = '', actor = null }) {
  const cur = cleanCurrency(currency);
  const balances = await currentBalances(db, { tenantId, lock: true });
  const before = totalOf(balances, cur);
  const boxes = [...balances.keys()].filter(key => key.endsWith(`|${cur}`)).map(key => key.slice(0, -(cur.length + 1)));
  for (const box of boxes) await writeBox(db, { tenantId, method: box, currency: cur, opening: 0, baselineNow: true, actor });
  await logEvent(db, { tenantId, method: '*', currency: cur, kind: 'reset_all', before, after: 0, note, actor });
  return { before, after: 0, boxes: boxes.length };
}

async function recentEvents(db, { tenantId, limit = 30 }) {
  const [rows] = await db.query(
    `SELECT id, method, currency, kind, balance_before, balance_after, note, actor, created_at
       FROM box_balance_events WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?`, [tenantId, limit]);
  return rows.map(row => ({
    id: row.id, method: row.method === GENERAL ? 'تسوية عامة' : row.method === '*' ? 'كل الخزائن' : row.method, currency: row.currency, kind: row.kind,
    before: Number(row.balance_before), after: Number(row.balance_after), note: row.note || '', actor: row.actor || '', at: row.created_at,
  }));
}

module.exports = { GENERAL, assertBoxCovers, configuredBoxes, currencyOfName, currentBalances, listBoxes, logEvent, mergeBoxes, recentEvents, resetAll, resetBox, setBoxBalance, setTotalBalance, sumsByBox, totalOf, writeBox };
