'use strict';

/**
 * What a new promo code may be. Checked before the INSERT, because the database either accepts nonsense (a 150 % code, a negative one: the checkout then says
 * «الكود غير صالح» to every customer while staff were told «تم إنشاء الكوبون») or answers a 500 (a code longer than the column).
 *
 * The checkout (lib/effectivePrice.js) takes a code only when the price after it is above 0 and below the price before. A percent is above 0 and at most
 * half (the owner's cap, lib/discountCap.js); a fixed amount (pounds) is above 0, and the checkout never lets it take more than half the price.
 */

const { MAX_OFFER_DISCOUNT_PERCENT } = require('./discountCap');

const CODE_RE = /^[\p{L}\p{N}_-]{3,50}$/u;
const MAX_FIXED = 1000000;

function fail(message, field) { return { error: { status: 400, message, field } }; }

function parsePromoInput(body = {}) {
  const code = String(body.code ?? '').trim().toUpperCase();
  if (!code) return fail('الكود والخصم مطلوبان', 'code');
  if (!CODE_RE.test(code)) return fail('الكود من 3 إلى 50 حرف أو رقم (يقبل - و _) من غير مسافات', 'code');

  const type = body.discount_type == null || body.discount_type === '' ? 'percent' : String(body.discount_type);
  if (!['percent', 'fixed'].includes(type)) return fail('نوع الخصم نسبة أو مبلغ ثابت', 'discount_type');

  const value = Number(body.discount_value);
  if (!Number.isFinite(value) || value <= 0) return fail('الكود والخصم مطلوبان', 'discount_value');
  if (type === 'percent' && value > MAX_OFFER_DISCOUNT_PERCENT) return fail(`أقصى نسبة خصم ${MAX_OFFER_DISCOUNT_PERCENT}%`, 'discount_value');
  if (type === 'fixed' && value > MAX_FIXED) return fail('مبلغ الخصم كبير أوي', 'discount_value');

  const min = body.min_order_amount == null || body.min_order_amount === '' ? 0 : Number(body.min_order_amount);
  if (!Number.isFinite(min) || min < 0 || min > MAX_FIXED * 10) return fail('الحد الأدنى للطلب مش صحيح', 'min_order_amount');

  let maxUses = null;
  if (body.max_uses != null && body.max_uses !== '' && Number(body.max_uses) !== 0) {
    maxUses = Number(body.max_uses);
    if (!Number.isInteger(maxUses) || maxUses < 1 || maxUses > 1000000) return fail('عدد مرات الاستخدام لازم يكون رقم صحيح موجب', 'max_uses');
  }

  let expiresAt = null;
  if (body.expires_at) {
    const date = new Date(body.expires_at);
    if (Number.isNaN(date.getTime())) return fail('تاريخ الانتهاء مش صحيح', 'expires_at');
    expiresAt = body.expires_at;
  }

  return { value: { code, type, discountValue: Math.round(value * 100) / 100, min: Math.round(min * 100) / 100, maxUses, expiresAt } };
}

module.exports = { parsePromoInput, CODE_RE, MAX_FIXED };
