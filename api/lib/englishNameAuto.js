'use strict';

/**
 * «خلي السيستم يعمل ترجمه ذكيه للاسم بالعربي مدام الموظف مدخلوش, وخلي في علامه تظهر الاسم دا ترجمتك ولا ادخال موظف يعني طلب من عميل» (25 Nov 2026, the owner).
 *
 * A client who holds a certificate (an institute one, or an additional request) and has no English name anywhere — not on the file (subscribers.name_en), not on a
 * request (certificate_requests.name_en), not typed on the certificate itself (course_completions.cert_name_en) — gets one from the Arabic name:
 *   1. the cache (english_name_translations, migration 451): what the AI answered for the same name before;
 *   2. the AI provider the institute set in «إعدادات AI» (lib/adminAi.js), asked for transliteration only, in common Egyptian spellings, as a JSON array — each
 *      answer is checked (Latin letters, two words at least: lib/bookingIdentity.js checkEnglishName) and cached;
 *   3. else, or for an answer that fails the check, the table below (deterministic: the same Arabic always gives the same English).
 * The name is written on the client's file with name_en_source='auto' and name_en_auto = the same text, and only where the file has no English name — a name an
 * employee or the client typed is never replaced. Whoever changes it later (the desk's edit, the client's data) makes it theirs: the source rule is nameSource().
 */

const { checkEnglishName } = require('./bookingIdentity');
const { generateAdminAi, resolveAiConfig } = require('./adminAi');
const { getTenantSetting } = require('./tenantSettings');
const logger = require('./logger');

const ARABIC = /[؀-ۿ]/;
const AI_BATCH = 25;

// Whole names first (the spelling Egyptians use on passports and certificates), then the letters.
const NAMES = new Map(Object.entries({
  محمد: 'Mohamed', احمد: 'Ahmed', محمود: 'Mahmoud', مصطفى: 'Mostafa', مصطفي: 'Mostafa', علي: 'Ali', على: 'Ali', عمر: 'Omar', عمرو: 'Amr', خالد: 'Khaled',
  حسن: 'Hassan', حسين: 'Hussein', ابراهيم: 'Ibrahim', اسماعيل: 'Ismail', يوسف: 'Youssef', يحيى: 'Yehia', يحيي: 'Yehia', طارق: 'Tarek', وليد: 'Walid',
  هشام: 'Hesham', شريف: 'Sherif', سامح: 'Sameh', سامي: 'Samy', كريم: 'Karim', ايمن: 'Ayman', اشرف: 'Ashraf', عادل: 'Adel', عماد: 'Emad', جمال: 'Gamal',
  كمال: 'Kamal', حمدي: 'Hamdy', حمدى: 'Hamdy', فتحي: 'Fathy', فتحى: 'Fathy', مجدي: 'Magdy', مجدى: 'Magdy', صلاح: 'Salah', سعيد: 'Saeed', سيد: 'Sayed',
  السيد: 'Elsayed', رمضان: 'Ramadan', ياسر: 'Yasser', ياسين: 'Yassin', زياد: 'Ziad', مازن: 'Mazen', مروان: 'Marwan', حازم: 'Hazem', مهاب: 'Mohab',
  نادر: 'Nader', رامي: 'Ramy', رامى: 'Ramy', تامر: 'Tamer', هاني: 'Hany', هانى: 'Hany', ماجد: 'Maged', منصور: 'Mansour', جابر: 'Gaber', عاطف: 'Atef',
  عصام: 'Essam', اسامة: 'Osama', اسامه: 'Osama', حمادة: 'Hamada', حماده: 'Hamada', عزت: 'Ezzat', رضا: 'Reda', سمير: 'Samir', فاروق: 'Farouk', رافت: 'Raafat',
  منى: 'Mona', مني: 'Mona', فاطمة: 'Fatma', فاطمه: 'Fatma', مريم: 'Mariam', سارة: 'Sara', ساره: 'Sara', نورا: 'Nora', نور: 'Nour', هبة: 'Heba', هبه: 'Heba',
  اية: 'Aya', ايه: 'Aya', اسماء: 'Asmaa', اسراء: 'Esraa', امل: 'Amal', امنية: 'Omnia', امنيه: 'Omnia', ياسمين: 'Yasmin', ريهام: 'Reham', رحاب: 'Rehab',
  دينا: 'Dina', ندى: 'Nada', ندي: 'Nada', هدى: 'Hoda', هدي: 'Hoda', سلمى: 'Salma', سلمي: 'Salma', شيماء: 'Shaimaa', شيما: 'Shaimaa', دعاء: 'Doaa',
  الاء: 'Alaa', علاء: 'Alaa', رانيا: 'Rania', نهى: 'Noha', نهي: 'Noha', نجلاء: 'Naglaa', سماح: 'Samah', عبير: 'Abeer', حنان: 'Hanan', ايمان: 'Eman',
  زينب: 'Zeinab', خديجة: 'Khadiga', خديجه: 'Khadiga', عائشة: 'Aisha', عايدة: 'Aida', نشوى: 'Nashwa', نشوي: 'Nashwa', ولاء: 'Walaa', وفاء: 'Wafaa',
  منة: 'Menna', منه: 'Menna', روان: 'Rawan', جنى: 'Gana', جنا: 'Gana', مي: 'Mai', مى: 'Mai', ريم: 'Reem', ليلى: 'Laila', ليلي: 'Laila', بسمة: 'Basma',
  بسمه: 'Basma', غادة: 'Ghada', غاده: 'Ghada', نهلة: 'Nahla', نهله: 'Nahla', مها: 'Maha', سعاد: 'Soad', عزة: 'Azza', عزه: 'Azza', حسام: 'Hossam',
  باسم: 'Bassem', هاجر: 'Hagar', جمعة: 'Gomaa', جمعه: 'Gomaa', شروق: 'Shorouk', نرمين: 'Nermin', سعد: 'Saad', رحمة: 'Rahma', رحمه: 'Rahma', حبيبة: 'Habiba', حبيبه: 'Habiba', بكر: 'Bakr', بسام: 'Bassam', شادي: 'Shady', شادى: 'Shady', مينا: 'Mina', بيتر: 'Peter', جرجس: 'Gerges', مايكل: 'Michael', عبده: 'Abdo',
}));
const ABD = new Map(Object.entries({ الله: 'Abdallah', الرحمن: 'Abdelrahman', الرحيم: 'Abdelrahim', العزيز: 'Abdelaziz', الحميد: 'Abdelhamid', الفتاح: 'Abdelfattah',
  الحليم: 'Abdelhalim', المنعم: 'Abdelmoneim', الناصر: 'Abdelnasser', الحكيم: 'Abdelhakim', الكريم: 'Abdelkarim', العظيم: 'Abdelazim', الغني: 'Abdelghany',
  اللطيف: 'Abdellatif', الرازق: 'Abdelrazek', الستار: 'Abdelsattar', الوهاب: 'Abdelwahab', الباسط: 'Abdelbaset', المجيد: 'Abdelmegid', السلام: 'Abdelsalam' }));
const LETTERS = {
  ا: 'a', أ: 'a', إ: 'e', آ: 'a', ب: 'b', ت: 't', ث: 'th', ج: 'g', ح: 'h', خ: 'kh', د: 'd', ذ: 'z', ر: 'r', ز: 'z', س: 's', ش: 'sh', ص: 's', ض: 'd', ط: 't',
  ظ: 'z', ع: 'a', غ: 'gh', ف: 'f', ق: 'k', ك: 'k', ل: 'l', م: 'm', ن: 'n', ه: 'h', ة: 'a', و: 'o', ي: 'y', ى: 'a', ئ: 'e', ؤ: 'o', ء: '',
};

/** The Arabic name as it is compared and cached: no diacritics or tatweel, one alef, single spaces. */
function normalizeArabicName(value) {
  return String(value ?? '').replace(/[ً-ْٰـ]/g, '').replace(/[أإآ]/g, 'ا').replace(/\s+/g, ' ').trim();
}

const capital = word => (word ? word[0].toUpperCase() + word.slice(1) : '');

const LONG_VOWELS = new Set(['ا', 'و', 'ي', 'ى', 'ة', 'ع']);
function lettersOf(word) {
  const chars = [...word];
  let out = '';
  chars.forEach((ch, index) => {
    const latin = LETTERS[ch] ?? '';
    // A «ي» or «و» inside a word reads as a long vowel; at the start it is a consonant (ي → y, و → w).
    if (ch === 'و' && index === 0) out += 'w';
    else if (ch === 'و' && index > 0) out += 'o';
    else if (ch === 'ي' && index > 0 && index < chars.length - 1) out += 'i';
    else out += latin;
    // Short vowels are not written in Arabic: two consonants at the start of a word take an «a» between them (رحمة → Rahma, بكر → Bakr).
    if (index === 0 && chars[1] && !LONG_VOWELS.has(ch) && !LONG_VOWELS.has(chars[1]) && ch !== 'و') out += 'a';
  });
  return capital(out.replace(/aa+/g, 'a'));
}

/** The table's English for an Arabic name: «محمد أحمد عبد الله» → «Mohamed Ahmed Abdallah». '' when nothing Arabic is in it. */
function transliterateArabicName(nameAr) {
  const words = normalizeArabicName(nameAr).split(' ').filter(Boolean);
  const out = [];
  for (let i = 0; i < words.length; i += 1) {
    const word = words[i];
    if (!ARABIC.test(word)) { if (/^[A-Za-z][A-Za-z'-]*$/.test(word)) out.push(capital(word.toLowerCase())); continue; }
    if ((word === 'عبد' || word === 'ابو') && words[i + 1]) {
      const next = words[i + 1];
      if (word === 'عبد' && ABD.has(next)) { out.push(ABD.get(next)); i += 1; continue; }
      const rest = next.startsWith('ال') ? next.slice(2) : next;
      out.push(`${word === 'عبد' ? 'Abdel' : 'Abo'}${(NAMES.get(rest) || lettersOf(rest)).toLowerCase()}`);
      i += 1; continue;
    }
    if (word.startsWith('عبد') && word.length > 3) { const rest = word.slice(3).replace(/^ال/, ''); out.push(ABD.get(`ال${rest}`) || `Abdel${lettersOf(rest).toLowerCase()}`); continue; }
    if (NAMES.has(word)) { out.push(NAMES.get(word)); continue; }
    if (word.startsWith('ال') && word.length > 3) { const rest = word.slice(2); out.push(`El${(NAMES.get(rest) || lettersOf(rest)).toLowerCase()}`); continue; }
    out.push(lettersOf(word));
  }
  return out.filter(Boolean).join(' ');
}

/** A name the certificate can carry: Latin letters, two words at least. */
const acceptable = value => {
  const checked = checkEnglishName(value);
  return checked.ok && checked.value ? checked.value : null;
};

const PROMPT = [
  'You transliterate Egyptian Arabic personal names into Latin letters for printed certificates.',
  'Rules: transliterate only — never translate a meaning, never add or drop a word, never add a title (Mr, Dr). Keep the order of the words.',
  'Use the common Egyptian passport spellings: محمد=Mohamed, أحمد=Ahmed, محمود=Mahmoud, مصطفى=Mostafa, علي=Ali, عمرو=Amr, حسين=Hussein, يوسف=Youssef,',
  'إبراهيم=Ibrahim, إسماعيل=Ismail, فاطمة=Fatma, مريم=Mariam, آية=Aya, أسماء=Asmaa, منة=Menna, عبد الله=Abdallah, عبد الرحمن=Abdelrahman, عبد العزيز=Abdelaziz,',
  'السيد=Elsayed, جمال=Gamal, ج=g as in Egypt. Each word starts with a capital letter. Latin letters and spaces only.',
  'Answer with a JSON array of strings only, one per name given, in the same order, and nothing else.',
].join(' ');

/** The AI's transliterations of up to AI_BATCH names, in order; null for an answer that is not a usable name. Throws when the provider fails. */
async function askAiForNames(config, names, fetchImpl = fetch) {
  // 0.1, not 0: lib/adminAi.js reads a temperature of 0 as unset (0.7).
  const text = await generateAdminAi({ ...config, temperature: 0.1 }, {
    systemPrompt: PROMPT,
    messages: [{ role: 'user', content: JSON.stringify(names) }],
    maxTokens: 60 + names.length * 30,
  }, fetchImpl);
  const body = String(text || '').replace(/^```(?:json)?/im, '').replace(/```\s*$/m, '').trim();
  const start = body.indexOf('['); const end = body.lastIndexOf(']');
  const list = start >= 0 && end > start ? JSON.parse(body.slice(start, end + 1)) : [];
  if (!Array.isArray(list) || list.length !== names.length) throw new Error('the AI answered a list of another length');
  return list.map(item => (typeof item === 'string' ? acceptable(item.replace(/\s+/g, ' ').trim()) : null));
}

/**
 * English names for Arabic names: Map<normalized Arabic, { nameEn, method: 'cache'|'ai'|'table' }>. The AI is asked only for names the cache lacks, in batches;
 * a failure of the provider is logged and the table answers for the rest.
 */
async function englishNamesFor(db, arabicNames, { config = null, fetchImpl = fetch } = {}) {
  const keys = [...new Set(arabicNames.map(normalizeArabicName).filter(key => key && ARABIC.test(key)))];
  const out = new Map();
  if (!keys.length) return out;
  const [cached] = await db.query('SELECT name_ar_key, name_en FROM english_name_translations WHERE name_ar_key IN (?)', [keys]);
  for (const row of cached) if (acceptable(row.name_en)) out.set(row.name_ar_key, { nameEn: row.name_en, method: 'cache' });
  const missing = keys.filter(key => !out.has(key));
  if (config && missing.length) {
    for (let at = 0; at < missing.length; at += AI_BATCH) {
      const batch = missing.slice(at, at + AI_BATCH);
      try {
        const answers = await askAiForNames(config, batch, fetchImpl);
        for (const [index, nameEn] of answers.entries()) {
          if (!nameEn) continue;
          out.set(batch[index], { nameEn, method: 'ai' });
          await db.query('INSERT IGNORE INTO english_name_translations (name_ar_key, name_en, method) VALUES (?, ?, ?)', [batch[index].slice(0, 191), nameEn.slice(0, 300), 'ai']);
        }
      } catch (error) {
        logger.warn('[english-name-auto] the AI could not answer; the table spells the rest', { error: String(error.message || error).slice(0, 200) });
        break;
      }
    }
  }
  for (const key of keys) {
    if (out.has(key)) continue;
    const nameEn = acceptable(transliterateArabicName(key));
    if (nameEn) out.set(key, { nameEn, method: 'table' });
  }
  return out;
}

/** The SQL that says a client has no English name anywhere a certificate reads one from (s = subscribers). */
const HAS_NO_ENGLISH_NAME_SQL = `(s.name_en IS NULL OR TRIM(s.name_en) = '' OR s.name_en NOT REGEXP '^[A-Za-z][A-Za-z .''-]* [A-Za-z][A-Za-z .''-]*$')
  AND NOT EXISTS (SELECT 1 FROM certificate_requests r WHERE r.tenant_id = s.tenant_id AND r.subscriber_id = s.id AND r.name_en REGEXP '^[A-Za-z][A-Za-z .''-]* [A-Za-z][A-Za-z .''-]*$')`;

/**
 * Gives every client of these (or, with no ids, every client holding a certificate) who has no English name one made from the Arabic name. Returns how many.
 * Never replaces a name: the UPDATE writes only where the file still has none.
 */
async function fillAutoEnglishNames(db, { tenantId, subscriberIds = null, limit = 200, fetchImpl = fetch, readSetting = getTenantSetting } = {}) {
  const ids = Array.isArray(subscriberIds) ? [...new Set(subscriberIds.map(String).filter(Boolean))].slice(0, 500) : null;
  if (ids && !ids.length) return 0;
  const [clients] = await db.query(
    `SELECT s.id, COALESCE(NULLIF(TRIM(s.name_ar), ''), s.name) AS name_ar FROM subscribers s
      WHERE s.tenant_id = ? AND s.deleted_at IS NULL AND ${HAS_NO_ENGLISH_NAME_SQL}
        ${ids ? 'AND s.id IN (?)' : `AND (EXISTS (SELECT 1 FROM course_completions cc WHERE cc.tenant_id = s.tenant_id AND cc.subscriber_id = s.id AND cc.status = 'active' AND cc.deleted_at IS NULL)
             OR EXISTS (SELECT 1 FROM certificate_requests r2 WHERE r2.tenant_id = s.tenant_id AND r2.subscriber_id = s.id))`}
        AND NOT EXISTS (SELECT 1 FROM course_completions c3 WHERE c3.tenant_id = s.tenant_id AND c3.subscriber_id = s.id AND TRIM(COALESCE(c3.cert_name_en, '')) <> '')
      LIMIT ?`, [tenantId, ...(ids ? [ids] : []), Math.max(1, Math.min(Number(limit) || 200, 1000))]);
  const named = clients.filter(row => ARABIC.test(String(row.name_ar || '')));
  if (!named.length) return 0;
  const settings = await readSetting('settings', { tenantId, fallback: {}, db }).catch(() => ({}));
  const config = resolveAiConfig(settings, 'admin');
  const english = await englishNamesFor(db, named.map(row => row.name_ar), { config, fetchImpl });
  let filled = 0;
  for (const row of named) {
    const found = english.get(normalizeArabicName(row.name_ar));
    if (!found) continue;
    const [result] = await db.query(
      `UPDATE subscribers SET name_en = ?, name_en_source = 'auto', name_en_auto = ?
        WHERE id = ? AND tenant_id = ? AND (name_en IS NULL OR TRIM(name_en) = '' OR name_en NOT REGEXP '^[A-Za-z][A-Za-z .''-]* [A-Za-z][A-Za-z .''-]*$')`,
      [found.nameEn, found.nameEn, row.id, tenantId]);
    if (Number(result.changedRows ?? result.affectedRows) > 0) filled += 1;
  }
  return filled;
}

const running = new Set();
/** The same, in the background, once at a time per tenant: what a list calls for the rows it is about to show without an English name. */
function fillAutoEnglishNamesSoon(db, options) {
  const key = options.tenantId;
  if (running.has(key)) return;
  running.add(key);
  fillAutoEnglishNames(db, options)
    .catch(error => logger.warn('[english-name-auto] fill failed', { error: String(error.message || error).slice(0, 200) }))
    .finally(() => running.delete(key));
}

/**
 * Where the English name a certificate prints came from: 'staff' · 'client' · 'auto' · null (from before the source was kept).
 * certNameEn: typed by the desk on this certificate (always an employee). Else the file's: 'auto' only while it is still the system's own text.
 * Else a request's name, with the request's source.
 */
function nameSource({ certNameEn = null, nameEn = null, nameEnSource = null, nameEnAuto = null, requestNameEn = null, requestNameEnSource = null } = {}) {
  if (acceptable(certNameEn)) return 'staff';
  if (acceptable(nameEn)) {
    if (nameEnSource === 'auto') return nameEnAuto && String(nameEnAuto).trim() === String(nameEn).trim() ? 'auto' : null;
    return nameEnSource === 'staff' || nameEnSource === 'client' ? nameEnSource : null;
  }
  if (acceptable(requestNameEn)) return requestNameEnSource === 'staff' || requestNameEnSource === 'client' ? requestNameEnSource : null;
  return null;
}

module.exports = { HAS_NO_ENGLISH_NAME_SQL, PROMPT, askAiForNames, englishNamesFor, fillAutoEnglishNames, fillAutoEnglishNamesSoon, nameSource, normalizeArabicName, transliterateArabicName };
