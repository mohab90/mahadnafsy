'use strict';
/**
 * A lead's source as the screens name it. The column is free text: the CRM's own Arabic names, and the codes that integrations and forms write (website, contact_form, facebook…).
 * Two spellings of one source are one line (shared/leadSources.ts sourceKey does the same on the leads page); the line carries the Arabic name, never the code.
 */
const NAMES = {
  whatsapp: 'واتساب', whatsapp_inbound: 'واتساب (رسالة واردة)', facebook: 'فيسبوك', instagram: 'إنستغرام', tiktok: 'تيك توك', google: 'جوجل',
  website: 'الموقع', contact_form: 'نموذج تواصل الموقع', referral: 'توصية', manual: 'إضافة يدوية', profile: 'الملف الشخصي', payment_method: 'تسجيل دفع',
  ai_chat: 'شات الـAI', checkout_intent: 'دخل صفحة الدفع ولم يكمل', messenger_inbound: 'ماسنجر (رسالة واردة)', instagram_inbound: 'إنستغرام (رسالة واردة)', whatsapp_reply: 'واتساب (رد)', lead_import: 'استيراد ليدز', csv: 'استيراد CSV', google_sheet: 'جدول Google Sheet', login: 'تسجيل دخول', other: 'أخرى',
};
const ALIAS = { 'شات الai': 'ai_chat', 'استيراد csv': 'csv', 'google sheet': 'google_sheet', 'جدول google sheet': 'google_sheet', 'تسجيل دخول': 'login', 'توصيه': 'referral', 'توصية': 'referral', 'الموقع': 'website', 'واتساب': 'whatsapp', 'فيسبوك': 'facebook', 'انستغرام': 'instagram', 'إنستغرام': 'instagram', 'جوجل': 'google', 'اخري': 'other', 'أخرى': 'other' };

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

/** The Arabic name of a source. Text already in Arabic stays as typed; a Latin code nobody mapped reads «أخرى» (never the code). */
function leadSourceLabel(raw) {
  const code = sourceCode(raw);
  if (code) return NAMES[code];
  return /[\u0600-\u06FF]/.test(String(raw)) ? String(raw).trim() : NAMES.other;
}

module.exports = { leadSourceLabel, sourceCode, NAMES };
