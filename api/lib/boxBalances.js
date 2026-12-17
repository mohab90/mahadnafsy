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
const { CATCH_ALL, PAYMOB, currencyOfName, keyOf, loadBoxCatalog } = require('./boxCatalog');

const GENERAL = '__general__';
const UNSPECIFIED = 'غير محدد';
const round2 = n => Math.round((Number(n) || 0) * 100) / 100;
const fail = (message, code, statusCode = 400) => Object.assign(new Error(message), { statusCode, code });

const PAID = "(p.status = 'paid' OR p.status IS NULL)";

/**
 * What moved in and out of each box beyond its opening, line by line: Map `${box}|${currency}` → Map(line → signed amount). The lines are the box statement's rows
 * (payments in; refunds; money taken out by withdrawal kind and account — salaries, advances, a partner's drawings; transfers; expenses). `since` limits all of it to what was
 * entered after it. sumsByBox adds the lines of a box up, so the statement and the balance can never disagree.
 *   payments        the paid payments merged from their raw spellings and read through the box aliases (a refund of part of one is its own negative row, line «refunds»)
 *   transfers       (only from the moment the rule went live, transfersCountFrom below) money that ARRIVED on the box — a row of the incoming transfers ledger (lib/incomingTransfers.js) — counted from the day it is recorded (23 Nov 2026, the owner: «دي فلوس
 *                   دخلت الخزنه بالفعل»). The one rule that keeps it from being counted twice: a transfer tied to a payment that is itself counted (paid, not deleted) is NOT counted here —
 *                   the payment is the one that counts that money. Tie it, and the box is unchanged; void the payment or delete the transfer, and the box goes back to what it held.
 *   refunds         partial refunds (negative payment rows) and a payment refunded in full after the box's baseline that the opening already held
 *   withdraw:…      what was withdrawn from the box and the expenses chosen as its direction (lib/boxWithdrawals.js)
 *   transfer_out / transfer_in   between boxes of one currency
 *   expenses        recorded against the box (expenses.box_method), from created_at — or from box_effective_at, the expense's own day, when the box was given later (lib/expenseBoxAssignment.js)
 */
/**
 * The moment the transfers rule went live for a tenant (migration 440, tenant_settings 'box_rules'.transfersCountFrom, a UTC instant), or null. A free ledger transfer is counted in its box only
 * when it was added at or after it: the older ones stay out until they are linked (then the payment counts). A tenant with NO setting (or an unreadable one) counts NONE of its free transfers —
 * the safe default, the box is then as it was before the rule.
 */
async function transfersCountFrom(db, tenantId) {
  const { getTenantSetting } = require('./tenantSettings');
  const rules = await getTenantSetting('box_rules', { tenantId, fallback: {}, db }).catch(() => ({}));
  const at = new Date(rules?.transfersCountFrom || '');
  return Number.isNaN(at.getTime()) ? null : at;
}

async function movementsByBox(db, { tenantId, since = null, catalog = null }) {
  const boxes = catalog || await loadBoxCatalog(db, tenantId);
  const lines = new Map();
  const add = (key, line, amount) => {
    if (!lines.has(key)) lines.set(key, new Map());
    if (!amount) return;
    const box = lines.get(key);
    box.set(line, round2((box.get(line) || 0) + amount));
  };
  const [rows] = await db.query(
    `SELECT p.payment_method AS method, p.currency, SUM(CASE WHEN p.amount >= 0 THEN p.amount ELSE 0 END) AS total, SUM(CASE WHEN p.amount < 0 THEN p.amount ELSE 0 END) AS refunded,
            SUM(CASE WHEN p.amount >= 0 AND p.fx_source = 'paymob_charge' THEN p.amount ELSE 0 END) AS charged_native,
            SUM(CASE WHEN p.amount >= 0 AND p.fx_source = 'paymob_charge' THEN p.amount_egp ELSE 0 END) AS charged_egp,
            SUM(CASE WHEN p.amount < 0 AND p.fx_source = 'paymob_charge' THEN p.amount ELSE 0 END) AS charged_refund_native,
            SUM(CASE WHEN p.amount < 0 AND p.fx_source = 'paymob_charge' THEN p.amount_egp ELSE 0 END) AS charged_refund_egp
       FROM payments p
      WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND ${PAID}${since ? ' AND p.created_at > ?' : ''}
      GROUP BY p.payment_method, p.currency`,
    since ? [tenantId, since] : [tenantId]);
  for (const row of rows) {
    const key = keyOf(row.method, row.currency, boxes);
    // A riyal or dollar card payment Paymob charged in pounds (fx_source 'paymob_charge', lib/finance.js) is pounds in the Paymob box, where its settlement
    // takes them out — not riyals in «أخرى».
    const chargedNative = Number(row.charged_native) || 0;
    add(key, 'payments', round2(Number(row.total) - chargedNative));
    if (chargedNative) add(keyOf(row.method, 'EGP', boxes), 'payments', Number(row.charged_egp));
    const refundNative = Number(row.charged_refund_native) || 0;
    add(key, 'refunds', round2(Number(row.refunded) - refundNative));
    if (refundNative) add(keyOf(row.method, 'EGP', boxes), 'refunds', Number(row.charged_refund_egp));
  }
  // The ledger's transfers that are not (yet) the money of a counted payment: what the manager saw arrive, in the box it arrived on.
  const countFrom = await transfersCountFrom(db, tenantId);
  const [arrived] = !countFrom ? [[]] : await db.query(
    `SELECT t.method, t.currency, SUM(t.amount) AS total FROM incoming_transfers t
      WHERE t.tenant_id = ? AND t.created_at >= ?${since ? ' AND t.created_at > ?' : ''}
        AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.tenant_id = t.tenant_id AND p.id = t.payment_id AND p.deleted_at IS NULL AND (p.status = 'paid' OR p.status IS NULL))
      GROUP BY t.method, t.currency`,
    since ? [tenantId, countFrom, since] : [tenantId, countFrom]);
  for (const row of arrived) add(keyOf(row.method, row.currency, boxes), 'transfers', Number(row.total));
  // A payment refunded in full is flipped to «refunded», so it drops out of the sums above. Made after the baseline that is right (it came in and went out). Made
  // before it, the opening already holds it, so what went back after the baseline (the refund's entry in the journal) is taken out here.
  if (since) {
    const [givenBack] = await db.query(
      `SELECT p.payment_method AS method, p.currency, SUM(p.amount) AS total FROM payments p
        WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND p.status = 'refunded' AND p.created_at <= ?
          AND EXISTS (SELECT 1 FROM journal_entries je WHERE je.tenant_id = p.tenant_id AND je.ref_type = 'refund' AND je.ref_id = p.id AND je.created_at > ?)
        GROUP BY p.payment_method, p.currency`, [tenantId, since, since]);
    for (const row of givenBack) add(keyOf(row.method, row.currency, boxes), 'refunds', -Number(row.total));
  }
  const [taken] = await db.query(
    `SELECT method, to_method, currency, kind, account_name, SUM(amount) AS total FROM box_withdrawals
      WHERE tenant_id = ? AND voided_at IS NULL${since ? ' AND created_at > ?' : ''}
      GROUP BY method, to_method, currency, kind, account_name`,
    since ? [tenantId, since] : [tenantId]);
  for (const row of taken) {
    const out = keyOf(row.method, row.currency, boxes, { stored: true });
    if (row.kind === 'transfer') {
      add(out, 'transfer_out', -Number(row.total));
      if (row.to_method) add(keyOf(row.to_method, row.currency, boxes, { stored: true }), 'transfer_in', Number(row.total));
    } else {
      add(out, `withdraw:${row.kind}:${row.account_name || ''}`, -Number(row.total));
    }
  }
  // An expense leaves the box it was recorded against (expenses.box_method); a deleted one has already given it back.
  const [spent] = await db.query(
    `SELECT box_method AS method, currency, SUM(amount) AS total FROM expenses
      WHERE tenant_id = ? AND deleted_at IS NULL AND box_method IS NOT NULL AND box_method <> ''${since ? ' AND COALESCE(box_effective_at, created_at) > ?' : ''}
      GROUP BY box_method, currency`,
    since ? [tenantId, since] : [tenantId]);
  for (const row of spent) add(keyOf(row.method, row.currency, boxes), 'expenses', -Number(row.total));
  return lines;
}

/** What is in each box beyond its opening, by (box, currency): the lines of movementsByBox added up. */
async function sumsByBox(db, { tenantId, since = null, catalog = null }) {
  const sums = new Map();
  for (const [key, box] of await movementsByBox(db, { tenantId, since, catalog })) {
    sums.set(key, round2([...box.values()].reduce((sum, amount) => sum + amount, 0)));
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
  for (const box of boxes.values()) if (catalog.entries.some(entry => entry.key === box.method && entry.currency === box.currency)) box.listed = true;
  // An archived box (removeBox) is hidden while it holds nothing; money that comes into it again brings it back.
  const archived = await archivedKeys(db, tenantId);
  // «غير محدد»: money from payments that carry no payment method at all. It is not a box anybody keeps — it is payments waiting for someone to say where they went.
  for (const box of boxes.values()) if (box.method === UNSPECIFIED) box.review = true;
  // 23 Nov 2026, «امسح كل الخزن الموجودة وفقط اتعامل مع الخزن المسجله من السيستم»: only the REGISTERED boxes are boxes. «أخرى» (where money of no registered box is read, in any currency) is
  // shown only while it holds something, as a row to be reviewed (review: true — not a box to pay from or move to); unregistered rows are listed by tools/unregistered-box-rows.cjs.
  for (const box of boxes.values()) if (catalog.active && box.method === CATCH_ALL) box.review = true;
  const shown = box => !archived.has(`${box.method}|${box.currency}`) || Math.abs(box.balance) > 0.004;
  const kept = box => !(catalog.active && box.method === CATCH_ALL) || Math.abs(box.balance) > 0.004;
  return { boxes: [...boxes.values()].filter(box => shown(box) && kept(box)), catalog, balances };
}

async function archivedKeys(db, tenantId) {
  const [rows] = await db.query('SELECT method, currency FROM box_archive WHERE tenant_id = ?', [tenantId]).catch(() => [[]]);
  return new Set(rows.map(row => `${row.method}|${row.currency}`));
}

const totalOf = (balances, currency) => round2([...balances].filter(([key]) => key.endsWith(`|${currency}`)).reduce((sum, [, value]) => sum + value.balance, 0));

/**
 * An expense takes its amount out of a box (15 Nov 2026): refused as a withdrawal is when the box holds less, unless the desk confirms (`force`). `giveBack` is what an
 * expense being edited already took from this same box. Runs inside the caller's transaction, with the tenant's box lock held, and reads the balances locked.
 */
async function assertBoxCovers(db, { tenantId, method, currency, amount, giveBack = 0, force = false, reason = '' }) {
  const catalog = await loadBoxCatalog(db, tenantId);
  const balances = await currentBalances(db, { tenantId, lock: true, catalog });
  const held = round2((balances.get(keyOf(method, currency, catalog))?.balance ?? 0) + giveBack);
  if (amount > held + 0.001 && !force) {
    throw Object.assign(new Error(`الرصيد (${held}) أقل من المبلغ. لو الرصيد غلط عدّله الأول، أو أكّد المصروف.`), { status: 409, statusCode: 409, code: 'BOX_INSUFFICIENT' });
  }
  // Confirmed past the balance, it is a decision with a reason: kept on the expense, so the minus can be explained later.
  if (force && amount > held + 0.001 && !String(reason || '').trim()) {
    throw Object.assign(new Error('اكتب سبب صرف مصروف أكبر من رصيد الخزنة.'), { status: 400, statusCode: 400, code: 'BOX_OVERDRAW_REASON_REQUIRED' });
  }
  return held;
}

/** Writes one row of the boxes' history; resolves its id. */
async function logEvent(db, { tenantId, method, currency, kind, before, after, note, actor }) {
  const id = uuidv4();
  await db.query(
    `INSERT INTO box_balance_events (id, tenant_id, method, currency, kind, balance_before, balance_after, note, actor)
     VALUES (?,?,?,?,?,?,?,?,?)`,
    [id, tenantId, method, currency, kind, before, after, String(note || '').trim().slice(0, 500) || null,
      (() => { const who = require('./activityIdentity').activityIdentity(actor).actor || actor; return who ? String(who).slice(0, 255) : null; })()]);
  return id;
}

// «تصفير الخزنة يعمل قيد في الدفاتر» (9 Dec 2026, the owner): what was in the box leaves «نقدية وبنوك» (1100, where every box is in the books — lib/boxWithdrawals.js)
// against «فروق تصفير الخزن» (3900, equity, which postJournalEntry adds to the chart on first use), so the books follow the boxes. A box that stood below zero is the same entry the other way.
const CASH = { code: '1100', name: 'نقدية وبنوك' };
const RESET_ACCOUNT = { code: '3900', name: 'فروق تصفير الخزن' };

// «تعديل الرصيد» and «تعديل الرصيد العام» move a box the same way, by what the count differs from the books (QA 48: they wrote no entry, so the boxes and
// the accounts drifted apart with every adjustment): `amount` is what leaves the box — the balance before less the balance set — under ref_type 'box_adjust'.
async function postResetEntry(db, { tenantId, refId, label, currency, amount, note, actor, refType = 'box_reset', verb = 'تصفير' }) {
  const finance = require('./finance');
  const { dateOnlyInTimeZone } = require('./dates');
  const egp = round2(await finance.toEgp(Math.abs(round2(amount)), currency, tenantId));
  if (!egp) return null;
  const out = amount > 0;
  return finance.postJournalEntry(refType, refId, dateOnlyInTimeZone(), `${verb} ${label}${note ? ` — ${String(note).trim().slice(0, 200)}` : ''}`, [
    { account_code: RESET_ACCOUNT.code, account_name: RESET_ACCOUNT.name, debit: out ? egp : 0, credit: out ? 0 : egp },
    { account_code: CASH.code, account_name: CASH.name, debit: out ? 0 : egp, credit: out ? egp : 0 },
  ], actor || 'system', db, tenantId);
}

/** A reset is a dated movement of money: refused, with the period's own message, when today's accounting period is closed. */
async function assertResetWritable(db, tenantId) {
  const { assertWritable } = require('./periodLock');
  const { dateOnlyInTimeZone } = require('./dates');
  await assertWritable(dateOnlyInTimeZone(), db, tenantId);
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

const LINE_LABEL = { payments: 'دفعات داخلة', transfers: 'تحويلات وصلت (مش مربوطة بدفعة)', refunds: 'مرتجعات', transfer_in: 'تحويلات داخلة من خزن تانية', transfer_out: 'تحويلات خارجة لخزن تانية', expenses: 'مصروفات', adjust: 'تعديل رصيد يدوي (عدّ الخزنة)' };
const KIND_LABEL = { partner: 'سحب شريك', expense: 'سحب على مصروف', other: 'سحب على حساب' };
const lineOf = line => {
  if (LINE_LABEL[line]) return { key: line, label: LINE_LABEL[line] };
  const [, kind, account] = line.split(':');
  return { key: line, label: account ? `${account} (${KIND_LABEL[kind] || 'سحب'})` : (KIND_LABEL[kind] || 'سحب') };
};

/**
 * One box's statement since its baseline: the opening, what came in, what went out, the balance — each line of movementsByBox by its name, so that
 * opening + in - out is the very balance currentBalances reports (the test and the screen both check it). `rows` are the movements themselves, newest first.
 */
async function boxStatement(db, { tenantId, method, currency, limit = 200 }) {
  const cur = cleanCurrency(currency);
  const catalog = await loadBoxCatalog(db, tenantId);
  const key = keyOf(method, cur, catalog, { stored: true });
  const balances = await currentBalances(db, { tenantId, catalog });
  const held = balances.get(key) || { balance: 0, opening: 0, since: null };
  const lines = (await movementsByBox(db, { tenantId, since: held.since, catalog })).get(key) || new Map();
  // A balance set by hand since the box's baseline is a line of its own, by who and why (17 Dec 2026): it was folded into the opening, and the Dokki
  // cash box's 45,789 «opening» was three counts nobody could see.
  const counts = await handCounts(db, { tenantId, key, catalog, since: held.since });
  const counted = round2(counts.reduce((sum, row) => sum + row.amount, 0));
  if (counted) lines.set('adjust', counted);
  held.opening = round2(held.opening - counted);
  const entries = [...lines].map(([line, amount]) => ({ ...lineOf(line), amount }));
  const incoming = entries.filter(entry => entry.amount > 0);
  const outgoing = entries.filter(entry => entry.amount < 0).map(entry => ({ ...entry, amount: -entry.amount }));
  const totalIn = round2(incoming.reduce((sum, entry) => sum + entry.amount, 0));
  const totalOut = round2(outgoing.reduce((sum, entry) => sum + entry.amount, 0));
  const computed = round2(held.opening + totalIn - totalOut);
  return {
    method: key.slice(0, key.lastIndexOf('|')), currency: cur, since: held.since, opening: held.opening, in: incoming, out: outgoing, totalIn, totalOut,
    balance: held.balance, addsUp: Math.abs(computed - held.balance) < 0.005,
    rows: [...await recentMovements(db, { tenantId, key, catalog, since: held.since, limit }), ...counts]
      .sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, limit),
  };
}

/** The balances set by hand on box `key` since `since`: each its difference, when, by whom and why. */
async function handCounts(db, { tenantId, key, catalog, since }) {
  const [events] = await db.query(
    `SELECT method, currency, balance_before, balance_after, note, actor, created_at AS at FROM box_balance_events
      WHERE tenant_id = ? AND kind = 'set_balance'${since ? ' AND created_at >= ?' : ''} ORDER BY created_at`, since ? [tenantId, since] : [tenantId]);
  const mine = await require('./staffNames').withStaffNames(tenantId, events.filter(row => keyOf(row.method, row.currency, catalog, { stored: true }) === key), 'actor', db);
  return mine.map(row => ({
    at: row.at, kind: 'adjust', amount: round2(Number(row.balance_after) - Number(row.balance_before)),
    note: [row.note || 'من غير سبب', row.actor ? `بواسطة ${row.actor}` : ''].filter(Boolean).join(' — '),
  })).filter(row => row.amount);
}

/** The movements behind a statement, newest first: payments in, refunds, withdrawals, transfers and expenses of the box since its baseline. */
async function recentMovements(db, { tenantId, key, catalog, since, limit }) {
  const rows = [];
  const mine = (method, currency, options) => keyOf(method, currency, catalog, options) === key;
  const [payments] = await db.query(
    `SELECT p.payment_method AS method, p.currency, p.amount, p.created_at AS at, p.receipt_no, p.transaction_id
       FROM payments p WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND ${PAID}${since ? ' AND p.created_at > ?' : ''} ORDER BY p.created_at DESC LIMIT 20000`,
    since ? [tenantId, since] : [tenantId]);
  for (const row of payments) {
    if (!mine(row.method, row.currency)) continue;
    rows.push({ at: row.at, kind: Number(row.amount) < 0 ? 'refund' : 'payment', amount: Number(row.amount), note: row.receipt_no ? `إيصال ${row.receipt_no}` : (row.transaction_id || '') });
    if (rows.length >= limit) break;
  }
  const countFrom = await transfersCountFrom(db, tenantId);
  const [arrived] = !countFrom ? [[]] : await db.query(
    `SELECT t.method, t.currency, t.amount, t.reference, t.sender_name, t.created_at AS at FROM incoming_transfers t
      WHERE t.tenant_id = ? AND t.created_at >= ?${since ? ' AND t.created_at > ?' : ''}
        AND NOT EXISTS (SELECT 1 FROM payments p WHERE p.tenant_id = t.tenant_id AND p.id = t.payment_id AND p.deleted_at IS NULL AND (p.status = 'paid' OR p.status IS NULL))
      ORDER BY t.created_at DESC LIMIT 5000`, since ? [tenantId, countFrom, since] : [tenantId, countFrom]);
  for (const row of arrived) if (mine(row.method, row.currency)) rows.push({ at: row.at, kind: 'transfer_arrived', amount: Number(row.amount), note: [row.reference ? `رقم العملية ${row.reference}` : '', row.sender_name || ''].filter(Boolean).join(' — ') });
  const [taken] = await db.query(
    `SELECT method, to_method, currency, kind, account_name, amount, note, created_at AS at FROM box_withdrawals
      WHERE tenant_id = ? AND voided_at IS NULL${since ? ' AND created_at > ?' : ''} ORDER BY created_at DESC LIMIT 5000`, since ? [tenantId, since] : [tenantId]);
  for (const row of taken) {
    if (mine(row.method, row.currency, { stored: true })) {
      rows.push({ at: row.at, kind: row.kind === 'transfer' ? 'transfer_out' : 'withdraw', amount: -Number(row.amount), note: row.kind === 'transfer' ? `إلى ${row.to_method}` : `${row.account_name || ''} ${row.note || ''}`.trim() });
    }
    if (row.kind === 'transfer' && row.to_method && mine(row.to_method, row.currency, { stored: true })) rows.push({ at: row.at, kind: 'transfer_in', amount: Number(row.amount), note: `من ${row.method}` });
  }
  const [spent] = await db.query(
    `SELECT box_method AS method, currency, amount, description, COALESCE(box_effective_at, created_at) AS at FROM expenses
      WHERE tenant_id = ? AND deleted_at IS NULL AND box_method IS NOT NULL AND box_method <> ''${since ? ' AND COALESCE(box_effective_at, created_at) > ?' : ''} ORDER BY COALESCE(box_effective_at, created_at) DESC LIMIT 5000`, since ? [tenantId, since] : [tenantId]);
  for (const row of spent) if (mine(row.method, row.currency)) rows.push({ at: row.at, kind: 'expense', amount: -Number(row.amount), note: row.description || '' });
  return rows.sort((a, b) => new Date(b.at) - new Date(a.at)).slice(0, limit);
}

/**
 * «حذف خزنة»: a box that holds nothing and never had a movement is deleted — off the institute's list (الإعدادات ← وسائل الدفع) and its zero opening row gone. One that has history is
 * ARCHIVED: hidden from the boxes and the pickers while it is at zero, and nothing it recorded is touched. A box with a balance is refused: move it or count it to zero first.
 * Paymob, which the system itself keeps, is only ever archived.
 */
async function removeBox(db, { tenantId, method, currency, actor = null }) {
  const cur = cleanCurrency(currency);
  const catalog = await loadBoxCatalog(db, tenantId);
  const key = keyOf(method, cur, catalog, { stored: true });
  const box = key.slice(0, key.lastIndexOf('|'));
  if (box === CATCH_ALL) throw fail('«أخرى» مش خزنة تتحذف — هي بتجمع فلوس الخزن اللي اتشالت', 'BOX_PROTECTED');
  const balances = await currentBalances(db, { tenantId, lock: true, catalog });
  const held = balances.get(key) || { balance: 0, opening: 0 };
  if (Math.abs(held.balance) > 0.004) throw fail(`الخزنة فيها رصيد (${held.balance}) — حوّله لخزنة تانية أو صفّره الأول`, 'BOX_NOT_EMPTY', 409);
  const moved = (await movementsByBox(db, { tenantId, catalog })).get(key);
  const [[events]] = await db.query('SELECT COUNT(*) AS n FROM box_balance_events WHERE tenant_id = ? AND method = ? AND currency = ?', [tenantId, box, cur]);
  const hasHistory = Boolean((moved && moved.size) || Number(events.n) || Math.abs(held.opening) > 0.004);
  const entry = catalog.entries.find(item => item.key === box && item.currency === cur);
  const result = hasHistory || box === PAYMOB ? 'archived' : 'deleted';
  if (result === 'archived') {
    await db.query('INSERT INTO box_archive (tenant_id, method, currency, archived_by) VALUES (?,?,?,?) ON DUPLICATE KEY UPDATE archived_at = NOW(), archived_by = VALUES(archived_by)',
      [tenantId, box, cur, actor ? String(actor).slice(0, 255) : null]);
  } else {
    await db.query('DELETE FROM box_balances WHERE tenant_id = ? AND method = ? AND currency = ?', [tenantId, box, cur]);
  }
  // Off the settings list in both cases — the list is what makes a box «listed»; the history stays readable under its name through the payments themselves.
  if (entry && !entry.builtin) {
    const { getTenantSetting, setTenantSetting } = require('./tenantSettings');
    const content = await getTenantSetting('content', { tenantId, fallback: {}, db });
    const kept = String(content?.['finance.payment_methods'] || '').split('||').map(name => name.trim()).filter(Boolean).filter(name => name !== entry.name);
    await setTenantSetting('content', { ...content, 'finance.payment_methods': kept.join('||') }, { tenantId, db });
  }
  await logEvent(db, { tenantId, method: box, currency: cur, kind: result === 'deleted' ? 'box_deleted' : 'box_archived', before: 0, after: 0, note: result === 'deleted' ? 'حذف خزنة بدون حركة' : 'أرشفة خزنة ليها حركة', actor });
  return { result, before: 0, after: 0 };
}

/**
 * الإعدادات ← وسائل الدفع saved with fewer boxes (25 Nov 2026, «مسح الخزن مش شغال»): a box taken off the list that still holds money would vanish and its money
 * reappear under «أخرى». Refused, in Arabic, naming each box and what it holds — move it to another box or zero it on the boxes page first, as «حذف» there says.
 */
async function assertRemovedBoxesEmpty(db, { tenantId, before, after }) {
  const names = value => String(value || '').split('||').map(name => name.trim()).filter(Boolean);
  const kept = new Set(names(after));
  const removed = names(before).filter(name => !kept.has(name));
  if (!removed.length) return;
  const catalog = await loadBoxCatalog(db, tenantId);
  if (!catalog.active) return;
  const balances = await currentBalances(db, { tenantId, catalog });
  const holding = [];
  for (const name of removed) {
    const entry = catalog.entries.find(item => item.name === name);
    if (!entry) continue;
    // A name that is one box with another listed name that stays (two spellings of one box) takes nothing away.
    if (catalog.entries.some(item => item !== entry && item.key === entry.key && item.currency === entry.currency && kept.has(item.name))) continue;
    const balance = balances.get(`${entry.key}|${entry.currency}`)?.balance || 0;
    if (Math.abs(balance) > 0.004) holding.push(`«${name}» فيها ${balance} ${entry.currency}`);
  }
  if (holding.length) {
    throw fail(`مينفعش تمسح خزنة فيها رصيد: ${holding.join('، ')} — حوّل رصيدها لخزنة تانية أو صفّرها من صفحة الخزائن الأول، وبعدين امسحها. سجلها كله بيفضل محفوظ.`, 'BOX_NOT_EMPTY', 409);
  }
}

const cleanCurrency = value => {
  const currency = String(value || 'EGP').toUpperCase();
  if (!['EGP', 'SAR', 'USD'].includes(currency)) throw fail('العملة لازم تكون EGP أو SAR أو USD', 'BOX_CURRENCY');
  return currency;
};

/**
 * Why a balance is set by hand, in words (17 Dec 2026, the owner: «خزنه كاش الدقي فيها خلل اتاكد منها واسبابها وهل حصل فيها تلاعب»). Three counts of the
 * Dokki cash box (+39,184, +30,475, −23,870) noted «تعديل الرصيد», «.» and «تعديل على الرصيد» were the whole of its 45,789 opening, and nothing said why the
 * money counted differed from what the system held. A count that moves a balance says what was found (a shortage, money not recorded, …).
 */
function countReason(note) {
  const text = String(note || '').trim();
  const words = text.replace(/[^\p{L}\p{N}]+/gu, '');
  if (words.length < 8 || /^(تعديل( على)? ?(ال)?رصيد|تعديل|ضبط|تصفير)$/u.test(text)) {
    throw fail('اكتب سبب التعديل بالتفصيل: إيه اللي اتعدّ ولقيت فرق ليه (عجز، فلوس متسجلتش، …)', 'BOX_REASON_REQUIRED');
  }
  return text;
}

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
  note = countReason(note);
  await assertResetWritable(db, tenantId);
  const balances = await currentBalances(db, { tenantId, lock: true });
  const before = balances.get(`${box}|${cur}`)?.balance ?? 0;
  await writeBox(db, { tenantId, method: box, currency: cur, opening: 0, baselineNow: true, actor });
  const eventId = await logEvent(db, { tenantId, method: box, currency: cur, kind: 'reset', before, after: 0, note, actor });
  const journalId = await postResetEntry(db, { tenantId, refId: eventId, label: `خزنة ${box === GENERAL ? 'التسوية العامة' : box}`, currency: cur, amount: before, note, actor });
  return { before, after: 0, journalId };
}

/** «تعديل الرصيد»: the box is set to the amount counted. */
async function setBoxBalance(db, { tenantId, method, currency, amount, note = '', actor = null }) {
  const cur = cleanCurrency(currency);
  const box = String(method || '').trim();
  const target = round2(amount);
  if (!box) throw fail('اختار الخزنة', 'BOX_REQUIRED');
  if (!Number.isFinite(Number(amount)) || Math.abs(target) > 1e11) throw fail('اكتب رصيد صحيح', 'BOX_AMOUNT');
  note = countReason(note);
  const balances = await currentBalances(db, { tenantId, lock: true });
  const current = balances.get(`${box}|${cur}`) || { balance: 0, opening: 0 };
  await assertResetWritable(db, tenantId);
  await writeBox(db, { tenantId, method: box, currency: cur, opening: round2(current.opening + target - current.balance), baselineNow: false, actor });
  const eventId = await logEvent(db, { tenantId, method: box, currency: cur, kind: 'set_balance', before: current.balance, after: target, note, actor });
  const journalId = await postResetEntry(db, { tenantId, refId: eventId, label: `خزنة ${box === GENERAL ? 'التسوية العامة' : box}`, currency: cur, amount: round2(current.balance - target), note, actor, refType: 'box_adjust', verb: 'تعديل رصيد' });
  return { before: current.balance, after: target, journalId };
}

/** «تعديل الرصيد العام»: the total in a currency is set; only the general adjustment moves. */
async function setTotalBalance(db, { tenantId, currency, amount, note = '', actor = null }) {
  const cur = cleanCurrency(currency);
  const target = round2(amount);
  if (!Number.isFinite(Number(amount)) || Math.abs(target) > 1e11) throw fail('اكتب رصيد صحيح', 'BOX_AMOUNT');
  note = countReason(note);
  const balances = await currentBalances(db, { tenantId, lock: true });
  const total = totalOf(balances, cur);
  const general = balances.get(`${GENERAL}|${cur}`) || { opening: 0 };
  await assertResetWritable(db, tenantId);
  await writeBox(db, { tenantId, method: GENERAL, currency: cur, opening: round2(general.opening + target - total), baselineNow: false, actor });
  const eventId = await logEvent(db, { tenantId, method: GENERAL, currency: cur, kind: 'set_total', before: total, after: target, note, actor });
  const journalId = await postResetEntry(db, { tenantId, refId: eventId, label: `الرصيد العام (${cur})`, currency: cur, amount: round2(total - target), note, actor, refType: 'box_adjust', verb: 'تعديل' });
  return { before: total, after: target, journalId };
}

/** «تصفير الكل»: every box in the currency, and the general adjustment, start again from 0. */
async function resetAll(db, { tenantId, currency, note = '', actor = null }) {
  const cur = cleanCurrency(currency);
  note = countReason(note);
  await assertResetWritable(db, tenantId);
  const balances = await currentBalances(db, { tenantId, lock: true });
  const before = totalOf(balances, cur);
  const boxes = [...balances.keys()].filter(key => key.endsWith(`|${cur}`)).map(key => key.slice(0, -(cur.length + 1)));
  for (const box of boxes) await writeBox(db, { tenantId, method: box, currency: cur, opening: 0, baselineNow: true, actor });
  const eventId = await logEvent(db, { tenantId, method: '*', currency: cur, kind: 'reset_all', before, after: 0, note, actor });
  const journalId = await postResetEntry(db, { tenantId, refId: eventId, label: `كل الخزائن (${cur})`, currency: cur, amount: before, note, actor });
  return { before, after: 0, boxes: boxes.length, journalId };
}

async function recentEvents(db, { tenantId, limit = 30 }) {
  const [rows] = await db.query(
    `SELECT id, method, currency, kind, balance_before, balance_after, note, actor, created_at
       FROM box_balance_events WHERE tenant_id = ? ORDER BY created_at DESC LIMIT ?`, [tenantId, limit]);
  const named = await require('./staffNames').withStaffNames(tenantId, rows, 'actor', db);
  return named.map(row => ({
    id: row.id, method: row.method === GENERAL ? 'تسوية عامة' : row.method === '*' ? 'كل الخزائن' : row.method, currency: row.currency, kind: row.kind,
    before: Number(row.balance_before), after: Number(row.balance_after), note: row.note || '', actor: row.actor || '', at: row.created_at,
  }));
}

module.exports = { UNSPECIFIED, GENERAL, archivedKeys, assertRemovedBoxesEmpty, boxStatement, removeBox, assertBoxCovers, configuredBoxes, currencyOfName, currentBalances, listBoxes, logEvent, mergeBoxes, movementsByBox, recentEvents, resetAll, resetBox, setBoxBalance, setTotalBalance, sumsByBox, totalOf, writeBox };
