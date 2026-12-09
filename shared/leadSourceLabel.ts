/**
 * A lead's source as the screens name it — the twin of api/lib/leadSourceLabels.js (a test keeps the two lists equal). The stored text is free: the CRM's Arabic names and
 * the codes forms and integrations write (website, contact_form, facebook…). A code reads as its Arabic name, never as itself.
 */
export const LEAD_SOURCE_NAMES: Record<string, string> = {
  whatsapp: 'واتساب', whatsapp_inbound: 'واتساب (رسالة واردة)', facebook: 'فيسبوك', instagram: 'إنستغرام', tiktok: 'تيك توك', google: 'جوجل',
  website: 'الموقع', contact_form: 'نموذج تواصل الموقع', referral: 'توصية', manual: 'إضافة يدوية', profile: 'الملف الشخصي', payment_method: 'تسجيل دفع',
  ai_chat: 'شات الـAI', checkout_intent: 'دخل صفحة الدفع ولم يكمل', messenger_inbound: 'ماسنجر (رسالة واردة)', instagram_inbound: 'إنستغرام (رسالة واردة)', whatsapp_reply: 'واتساب (رد)', lead_import: 'استيراد ليدز', csv: 'استيراد CSV', google_sheet: 'جدول Google Sheet', login: 'تسجيل حساب بالموقع', other: 'أخرى',
};
const ALIAS: Record<string, string> = {
  chatbot: 'ai_chat', 'شات الai': 'ai_chat', 'استيراد csv': 'csv', 'google sheet': 'google_sheet', 'جدول google sheet': 'google_sheet', 'تسجيل دخول': 'login', 'تسجيل حساب بالموقع': 'login', 'توصيه': 'referral', 'توصية': 'referral',
  'الموقع': 'website', 'واتساب': 'whatsapp', 'فيسبوك': 'facebook', 'انستغرام': 'instagram', 'إنستغرام': 'instagram', 'جوجل': 'google', 'اخري': 'other', 'أخرى': 'other',
};

function sourceCode(raw: string | null | undefined): string | null {
  const text = String(raw ?? '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (!text) return 'other';
  if (LEAD_SOURCE_NAMES[text]) return text;
  const plain = String(raw).trim().toLowerCase().replace(/\s+/g, ' ');
  if (ALIAS[plain]) return ALIAS[plain];
  if (/face ?book|fb|فيس/.test(plain)) return 'facebook';
  if (/insta|انستا/.test(plain)) return 'instagram';
  if (/whats|واتس/.test(plain)) return 'whatsapp';
  return null;
}

// Arabic text that spells one of these names once the article, hamza, ya and ta marbuta are put on one footing is that name (api/lib/leadSourceLabels.js the same).
const ARABIC_NAMES = ['الصحة النفسية', 'عرض 24 ساعة'];
const foldArabic = (text: string) => String(text).trim().replace(/[\u064B-\u065F\u0670\u0640\u200B-\u200F\u061C]/g, '').replace(/[إأآٱ]/g, 'ا').replace(/[ىیئ]/g, 'ي').replace(/ک/g, 'ك').replace(/ة/g, 'ه')
  .split(/\s+/).map(word => (word.length > 3 && word.startsWith('ال') ? word.slice(2) : word)).join(' ');
const ARABIC_BY_FOLD = new Map(ARABIC_NAMES.map(name => [foldArabic(name), name]));

/** The Arabic name of a source; Arabic text stays as typed (or the one of ARABIC_NAMES it spells), a Latin code nobody mapped reads «أخرى». */
export function leadSourceLabel(raw: string | null | undefined): string {
  const code = sourceCode(raw);
  if (code) return LEAD_SOURCE_NAMES[code];
  return /[\u0600-\u06FF]/.test(String(raw)) ? (ARABIC_BY_FOLD.get(foldArabic(String(raw))) || String(raw).trim()) : LEAD_SOURCE_NAMES.other;
}

/** The Arabic name of a source the system knows (a code, or the CRM's own name for one), null for free text nobody mapped. */
export function knownSourceName(raw: string | null | undefined): string | null {
  const code = sourceCode(raw);
  return code ? LEAD_SOURCE_NAMES[code] : null;
}

/** Counts by stored source, added up by name, biggest first. */
export function namedSourceCounts(counts: Record<string, number> | [string, number][]): [string, number][] {
  const entries: [string, number][] = Array.isArray(counts) ? counts : Object.entries(counts);
  const merged = new Map<string, number>();
  for (const [source, count] of entries) merged.set(leadSourceLabel(source), (merged.get(leadSourceLabel(source)) || 0) + (Number(count) || 0));
  return [...merged].sort((a, b) => b[1] - a[1]);
}
