// How a marketing discount rule (tenant setting `discounts`, التسويق ← الخصومات) reads on a screen — one place for «مركز التسويق» and «الخصومات».
// The marketing hub read the rules as if they were promo-code rows (code / value / isActive): a rule with no code showed an empty code and «undefined ج»,
// and a «كورس بعينه» rule never said which course (live test, 17 Dec 2026). A rule without a code is an automatic discount by design (it lowers the
// price on the site by itself, api/lib/effectivePrice.js), so it reads «تلقائي — من غير كود», not as a broken coupon.
import type { DiscountRule } from '../types';
import { MAX_OFFER_DISCOUNT_PERCENT } from '../../shared/siteOffers';

export const DISCOUNT_RULE_TYPE_LABEL: Record<string, string> = {
  course: 'كورس بعينه', bundle: 'مسار/باقة', all_courses: 'كل الكورسات', therapist_consultation: 'مستشار بعينه', all_consultations: 'كل الاستشارات',
  percent: 'نسبة', fixed: 'مبلغ',
};

type Named = { id: string; title?: string; name?: string };
export type DiscountTargets = { courses?: Named[]; bundles?: Named[]; therapists?: Named[] };

const finite = (value: unknown): number | null => {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(String(value).replace(/,/g, '').trim());
  return Number.isFinite(n) ? n : null;
};

/** The code a customer types, or '' for an automatic rule. */
export const discountRuleCode = (rule: Partial<DiscountRule>): string => String(rule.promoCode || rule.code || '').trim().toUpperCase();

/** The percent the rule takes off (null for a fixed amount or nothing set). */
export const discountRulePercent = (rule: Partial<DiscountRule>): number | null =>
  rule.type === 'fixed' ? null : finite(rule.discountPercent) ?? finite(rule.value);

/** «10%», «500 ج» or «—» — never «undefined». */
export function discountRuleValueLabel(rule: Partial<DiscountRule>): string {
  if (rule.type === 'fixed') {
    const amount = finite(rule.value);
    return amount !== null && amount > 0 ? `${amount.toLocaleString('ar-EG-u-nu-latn')} ج` : '—';
  }
  const percent = discountRulePercent(rule);
  return percent !== null && percent > 0 ? `${percent}%` : '—';
}

export const discountRuleActive = (rule: Partial<DiscountRule>): boolean => Boolean(rule.active ?? rule.isActive);

/** Whether the rule takes more than the owner's cap (50%): flagged on the screens; the checkout never charges more than the cap anyway. */
export const discountRuleOverCap = (rule: Partial<DiscountRule>): boolean => (discountRulePercent(rule) ?? 0) > MAX_OFFER_DISCOUNT_PERCENT;

/**
 * What a targeted rule is on: the course's, path's or doctor's name; a warning when it names nothing or an item no longer in the catalogue.
 * Empty for the general kinds (كل الكورسات / كل الاستشارات), whose type label says it all.
 */
export function discountRuleTarget(rule: Partial<DiscountRule>, { courses = [], bundles = [], therapists = [] }: DiscountTargets): { label: string; missing: boolean } {
  const list = rule.type === 'course' ? courses : rule.type === 'bundle' ? bundles : rule.type === 'therapist_consultation' ? therapists : null;
  if (!list) return { label: '', missing: false };
  const what = rule.type === 'course' ? 'الكورس' : rule.type === 'bundle' ? 'المسار' : 'المستشار';
  const id = String(rule.targetId || '').trim();
  if (!id) return { label: `${what} مش متحدد`, missing: true };
  const found = list.find(item => item.id === id);
  return found ? { label: String(found.title || found.name || id), missing: false } : { label: `${what} مش موجود (${id})`, missing: true };
}
