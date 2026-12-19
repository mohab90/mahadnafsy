'use strict';

/**
 * What the marketing discount rules (tenant setting `discounts`, التسويق ← الخصومات) may hold, checked on PUT /api/admin/discounts. The route saved
 * whatever the screen sent: a rule could take 70% off (over the owner's 50% cap, lib/discountCap.js) and a rule could be saved half-filled, which the
 * marketing page then listed as «undefined ج» (live test, 17 Dec 2026).
 *
 * A rule is one of two kinds, both live at checkout (lib/effectivePrice.js):
 *   automatic — no code: it lowers the item's price on the site by itself;
 *   coded     — a code the customer types (the promo_codes table is the other, usage-counted, kind of code).
 *
 * A rule already stored over the cap is not refused while it stays as it was: the screen flags it and nothing changes the data. The checkout already
 * never charges more than the cap (cappedPercent). Any new rule, or a stored one whose percent was changed, is held to the cap.
 */

const { MAX_OFFER_DISCOUNT_PERCENT } = require('./discountCap');

const RULE_TYPES = ['course', 'bundle', 'all_courses', 'therapist_consultation', 'all_consultations'];
const TARGETED = new Set(['course', 'bundle', 'therapist_consultation']);
const CODE_RE = /^[\p{L}\p{N}_-]{3,50}$/u;

const percentOf = rule => Number(String(rule?.discountPercent ?? '').replace(/,/g, '').trim());
const codeOf = rule => String(rule?.promoCode ?? rule?.code ?? '').trim().toUpperCase();

/** Whether a stored rule takes more than the cap (for the screens' flag). */
const ruleOverCap = rule => percentOf(rule) > MAX_OFFER_DISCOUNT_PERCENT;

/**
 * Checks the whole list the screen sends against the stored one. Returns { value } (the list, codes upper-cased) or { error: { status, message, index } }.
 */
function parseDiscountRules(body, stored = []) {
  if (!Array.isArray(body)) return { error: { status: 400, message: 'قايمة الخصومات لازم تكون list' } };
  const before = new Map((Array.isArray(stored) ? stored : []).filter(rule => rule && rule.id).map(rule => [String(rule.id), rule]));
  const seenCodes = new Set();
  const value = [];
  for (let index = 0; index < body.length; index += 1) {
    const rule = body[index];
    const fail = message => ({ error: { status: 400, message, index } });
    if (!rule || typeof rule !== 'object' || !rule.id) return fail('في خصم ناقص بياناته (من غير id)');
    const old = before.get(String(rule.id));
    const unchanged = old && percentOf(old) === percentOf(rule);
    if (!RULE_TYPES.includes(String(rule.type))) {
      // An old rule of another shape stays as it was; nothing new is saved in it.
      if (old && JSON.stringify(old) === JSON.stringify(rule)) { value.push(rule); continue; }
      return fail('نوع الخصم مش معروف');
    }
    const percent = percentOf(rule);
    if (!Number.isFinite(percent) || percent <= 0 || percent >= 100) return fail('نسبة الخصم لازم تكون رقم أكبر من صفر');
    if (percent > MAX_OFFER_DISCOUNT_PERCENT && !unchanged) return fail(`أقصى نسبة خصم ${MAX_OFFER_DISCOUNT_PERCENT}% — النسبة ${percent}% أكبر من المسموح`);
    if (TARGETED.has(rule.type) && !String(rule.targetId || '').trim()) {
      if (!old || String(old.targetId || '') !== String(rule.targetId || '')) {
        return fail(rule.type === 'course' ? 'اختار الكورس اللي عليه الخصم' : rule.type === 'bundle' ? 'اختار المسار اللي عليه الخصم' : 'اختار المستشار اللي عليه الخصم');
      }
    }
    const code = codeOf(rule);
    if (code) {
      if (!CODE_RE.test(code)) return fail('الكود من 3 إلى 50 حرف أو رقم (يقبل - و _) من غير مسافات');
      if (seenCodes.has(code)) return fail(`الكود ${code} متكرر في خصمين`);
      seenCodes.add(code);
    }
    value.push(code ? { ...rule, promoCode: code } : rule);
  }
  return { value };
}

module.exports = { parseDiscountRules, ruleOverCap, RULE_TYPES };
