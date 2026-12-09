'use strict';
/**
 * One place that decides what an expense category is.
 *
 * The categories are the institute's own list, kept in الإعدادات › فئات المصاريف
 * (tenant setting sys_expense_categories, defaults below). An expense stores the
 * category's key in capitals (RENT, SUPPLIES, …) and every screen shows its label.
 * The list used to be ignored: the screen offered six fixed names and the column
 * an ENUM of nine, so a category added in settings became «أخرى» (migration 264).
 *
 * budgets.category is free text holding the Arabic label, so the budget screen
 * looks a code's label up here too — keyed by the code alone, no budget row ever
 * found its spend.
 */

const DEFAULT_EXPENSE_CATEGORIES = Object.freeze([
  { key: 'rent',        label: 'إيجار',        is_active: true },
  { key: 'salaries',    label: 'رواتب',         is_active: true },
  { key: 'marketing',   label: 'تسويق',        is_active: true },
  { key: 'utilities',   label: 'فواتير',       is_active: true },
  { key: 'supplies',    label: 'مستلزمات',     is_active: true },
  { key: 'maintenance', label: 'صيانة',        is_active: true },
  { key: 'software',    label: 'برامج / تقنية', is_active: true },
  { key: 'travel',      label: 'مواصلات',      is_active: true },
  { key: 'other',       label: 'أخرى',         is_active: true },
]);

// The names the old fixed list wrote, read back the same way.
const EXPENSE_CATEGORY_DB = Object.freeze({
  'رواتب': 'SALARIES',
  'تسويق': 'MARKETING',
  'إيجار': 'RENT',
  'برمجيات': 'SOFTWARE',
  'معدات': 'EQUIPMENT',
  'فواتير': 'UTILITIES',
  'صيانة': 'MAINTENANCE',
  'مواصلات': 'TRAVEL',
  'مستلزمات': 'SUPPLIES',
  'أخرى': 'OTHER',
});

const EXPENSE_CATEGORY_LABEL = Object.freeze({
  SALARIES: 'رواتب', MARKETING: 'تسويق', RENT: 'إيجار', SOFTWARE: 'برمجيات', EQUIPMENT: 'معدات',
  UTILITIES: 'فواتير', MAINTENANCE: 'صيانة', TRAVEL: 'مواصلات', SUPPLIES: 'مستلزمات', OTHER: 'أخرى',
});

const codeOf = key => String(key || '').trim().toUpperCase().replace(/[^A-Z0-9_]+/g, '_').slice(0, 40);

/** The settings' list as [{ code, label, active }], OTHER always present. */
function normaliseCategories(list) {
  const rows = (Array.isArray(list) && list.length ? list : DEFAULT_EXPENSE_CATEGORIES)
    .map(item => ({ code: codeOf(item?.key), label: String(item?.label || '').trim(), active: item?.is_active !== false }))
    .filter(item => item.code && item.label);
  if (!rows.some(item => item.code === 'OTHER')) rows.push({ code: 'OTHER', label: 'أخرى', active: true });
  return rows;
}

async function loadExpenseCategories(tenantId) {
  const { getTenantSetting } = require('./tenantSettings');
  const saved = await getTenantSetting('sys_expense_categories', { tenantId, fallback: null }).catch(() => null);
  return normaliseCategories(saved);
}

/** A label or a key, in either spelling, to the code that is stored; OTHER when unknown. */
function expenseCategory(value, categories = null) {
  const raw = String(value || 'OTHER').trim();
  if (categories) {
    const byLabel = categories.find(item => item.label === raw);
    if (byLabel) return byLabel.code;
    const code = codeOf(raw);
    if (categories.some(item => item.code === code)) return code;
  }
  const code = EXPENSE_CATEGORY_DB[raw] || codeOf(raw);
  return EXPENSE_CATEGORY_LABEL[code] ? code : 'OTHER';
}

/** The label a stored code reads as — the settings' first, then the built-in names. */
function expenseCategoryLabel(code, categories = null) {
  const key = String(code || 'OTHER').toUpperCase();
  return categories?.find(item => item.code === key)?.label || EXPENSE_CATEGORY_LABEL[key] || 'أخرى';
}

/**
 * Rows grouped by a stored category code, read back under the category's Arabic
 * name (codes and settings-made ids alike). Rows that share a name are added
 * together — «أخرى» is one line however many codes fall into it. The sum keys
 * are numbers; the code key is replaced by the label.
 */
function mergeByCategoryLabel(rows, categories, codeKey = 'category', sumKeys = ['total']) {
  const merged = new Map();
  for (const row of rows || []) {
    const label = expenseCategoryLabel(row[codeKey], categories);
    const into = merged.get(label) || { ...Object.fromEntries(sumKeys.map(key => [key, 0])), [codeKey]: label };
    for (const key of sumKeys) into[key] += Number(row[key]) || 0;
    merged.set(label, into);
  }
  return [...merged.values()];
}

/**
 * The account in the books an expense category is posted to (9 Dec 2026, «أخرى 371K تتصنف»). Only the built-in codes had an account; every category made in
 * settings — «الكهرباء», «شهادات البورد», «مشتريات بوفيه» — and OTHER, which the institute renamed «رواتب موظفين», all went to 5900 «مصروفات أخرى», so the
 * salaries and utilities accounts read 0. A built-in code (but OTHER) keeps its own account; OTHER and a settings-made category are read by their name, the
 * first rule that matches winning — maintenance before utilities («صيانة الكهرباء»), equipment before utilities («شراء ادوات كهربائية»).
 */
const ACCOUNT_BY_NAME = [
  ['MAINTENANCE', /صيان|غسيل/],
  ['EQUIPMENT', /اثاث|أثاث|اجهز|أجهز|ادوات كهرب|أدوات كهرب|ادوات سباك|أدوات سباك|معدات/],
  ['SALARIES', /رواتب|مرتب|اجور|أجور|مكاف|تارجيت|عمولة المحاضر|عيدي|رصيد الاجازات|رصيد الإجازات|تأمينات|تامينات/],
  ['RENT', /ايجار|إيجار/],
  ['UTILITIES', /كهرباء|مياه|غاز|فاتور|انترنت|إنترنت|اتصالات|خط الارض|خط الأرض|كارت شحن/],
  ['SOFTWARE', /برامج|برمجي|تقني|اشتراك/],
  ['MARKETING', /تسويق|اعلان|إعلان/],
  ['CERTIFICATES', /شهادات|شهادة/],
  ['PRINTING', /مطبوع|طباع|وراق|ورق|اقلام|أقلام|كارنيه/],
  ['HOSPITALITY', /بوفيه|ضياف|منظف|مناديل|معطر|نظافة|الحارس|اكراميات|إكراميات|حفلة|تورت/],
  ['BANK_FEES', /عمولة (ال)?(ارسال|إرسال|سحب)|عمولة تحويل/],
  ['TRAVEL', /مواصلات|انتقال|شحن|توصيل|سفر/],
];
function expenseAccountKey(code, categories = null) {
  const key = String(code || 'OTHER').toUpperCase();
  if (key !== 'OTHER' && EXPENSE_CATEGORY_LABEL[key]) return key;
  const label = categories?.find(item => item.code === key)?.label || '';
  return ACCOUNT_BY_NAME.find(([, rule]) => rule.test(label))?.[0] || 'OTHER';
}

module.exports = {
  mergeByCategoryLabel, expenseAccountKey,
  DEFAULT_EXPENSE_CATEGORIES, EXPENSE_CATEGORY_DB, EXPENSE_CATEGORY_LABEL,
  normaliseCategories, loadExpenseCategories, expenseCategory, expenseCategoryLabel,
};
