'use strict';
/**
 * A lead's source as the screens name it. The column is free text: the CRM's own Arabic names, and the codes that integrations and forms write (website, contact_form, facebook…).
 * Two spellings of one source are one line (shared/leadSources.ts sourceKey does the same on the leads page); the line carries the Arabic name, never the code.
 */
const NAMES = {
  whatsapp: 'واتساب', whatsapp_inbound: 'واتساب (رسالة واردة)', facebook: 'فيسبوك', instagram: 'إنستغرام', tiktok: 'تيك توك', google: 'جوجل',
  website: 'الموقع', contact_form: 'نموذج تواصل الموقع', referral: 'توصية', manual: 'إضافة يدوية', profile: 'الملف الشخصي', payment_method: 'تسجيل دفع',
  ai_chat: 'شات الـAI', checkout_intent: 'دخل صفحة الدفع ولم يكمل', messenger_inbound: 'ماسنجر (رسالة واردة)', instagram_inbound: 'إنستغرام (رسالة واردة)', whatsapp_reply: 'واتساب (رد)', lead_import: 'استيراد ليدز', csv: 'استيراد CSV', google_sheet: 'جدول Google Sheet', login: 'تسجيل حساب بالموقع', other: 'أخرى',
};
const ALIAS = { chatbot: 'ai_chat', 'شات الai': 'ai_chat', 'استيراد csv': 'csv', 'google sheet': 'google_sheet', 'جدول google sheet': 'google_sheet', 'تسجيل دخول': 'login', 'تسجيل حساب بالموقع': 'login', 'توصيه': 'referral', 'توصية': 'referral', 'الموقع': 'website', 'واتساب': 'whatsapp', 'فيسبوك': 'facebook', 'انستغرام': 'instagram', 'إنستغرام': 'instagram', 'جوجل': 'google', 'اخري': 'other', 'أخرى': 'other' };

/** The code a stored source stands for, or null when it is free text nobody mapped. */
function sourceCode(raw) {
  const text = String(raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!text) return 'other';
  if (NAMES[text]) return text;
  const plain = String(raw).trim().toLowerCase().replace(/\s+/g, ' ');
  if (ALIAS[plain]) return ALIAS[plain];
  if (/face ?book|fb|فيس/.test(plain)) return 'facebook';
  if (/insta|انستا/.test(plain)) return 'instagram';
  if (/whats|واتس/.test(plain)) return 'whatsapp';
  return null;
}

// 4 Dec 2026, the evaluation: «الصحة النفسية» (5,018 leads) and «صحة نفسية» (2,216) were two sources, «عرض 24 ساعة» and «عرض 24 ساعه» too. Arabic text is one of these
// names when it is the same words once the article, hamza, ya and ta marbuta are put on one footing (shared/leadSourceLabel.ts the same).
const ARABIC_NAMES = ['الصحة النفسية', 'عرض 24 ساعة'];
const foldArabic = text => String(text).trim().replace(/[\u064B-\u065F\u0670\u0640\u200B-\u200F\u061C]/g, '').replace(/[إأآٱ]/g, 'ا').replace(/[ىیئ]/g, 'ي').replace(/ک/g, 'ك').replace(/ة/g, 'ه')
  .split(/\s+/).map(word => (word.length > 3 && word.startsWith('ال') ? word.slice(2) : word)).join(' ');
const ARABIC_BY_FOLD = new Map(ARABIC_NAMES.map(name => [foldArabic(name), name]));

/** The Arabic name of a source. Text already in Arabic stays as typed (or the one of ARABIC_NAMES it spells); a Latin code nobody mapped reads «أخرى» (never the code). */
function leadSourceLabel(raw) {
  const code = sourceCode(raw);
  if (code) return NAMES[code];
  return /[\u0600-\u06FF]/.test(String(raw)) ? (ARABIC_BY_FOLD.get(foldArabic(raw)) || String(raw).trim()) : NAMES.other;
}

module.exports = { leadSourceLabel, sourceCode, NAMES };
