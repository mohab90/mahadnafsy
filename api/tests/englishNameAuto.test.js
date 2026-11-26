'use strict';
/**
 * «خلي السيستم يعمل ترجمه ذكيه للاسم بالعربي مدام الموظف مدخلوش, وخلي في علامه تظهر الاسم دا ترجمتك ولا ادخال موظف يعني طلب من عميل» (25 Nov 2026).
 * lib/englishNameAuto.js without a database: the table's spellings, the AI asked with a strict prompt (a stub stands for the provider — no real call), a bad or
 * failed answer falling back to the table, and the rule that says where a printed name came from.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const auto = require('../lib/englishNameAuto');

test('the table spells common Egyptian names as passports do, the «عبد» names as one word, and the same Arabic always the same way', () => {
  const t = auto.transliterateArabicName;
  assert.equal(t('محمد أحمد عبد الله'), 'Mohamed Ahmed Abdallah');
  assert.equal(t('فاطمة السيد'), 'Fatma Elsayed');
  assert.equal(t('آية محمود مصطفى'), 'Aya Mahmoud Mostafa');
  assert.equal(t('عبدالرحمن خالد'), 'Abdelrahman Khaled');
  assert.equal(t('إسراء   إبراهيم'), 'Esraa Ibrahim', 'any alef, any spacing');
  assert.equal(t('رحمة وائل'), 'Rahma Wael', 'a word not on the list is spelled letter by letter');
  assert.equal(t('مُحَمَّد'), 'Mohamed', 'the diacritics are not letters');
  assert.equal(t(''), '');
  assert.equal(t('محمد أحمد'), t('محمد احمد'));
});

test('the AI is asked for transliteration only, as a JSON array — its answers are checked, and a list of another length is refused', async () => {
  let sent = null;
  const fetchImpl = async (url, options) => {
    sent = { url, body: JSON.parse(options.body) };
    return { ok: true, json: async () => ({ content: [{ text: '["Mohamed Ahmed", "x", "منى"]' }] }) };
  };
  const config = { provider: 'claude', apiKey: 'stub-key-not-real', model: 'claude-stub' };
  const answers = await auto.askAiForNames(config, ['محمد أحمد', 'سين', 'منى علي'], fetchImpl);
  assert.deepEqual(answers, ['Mohamed Ahmed', null, null], 'one word, or Arabic, is not a name the certificate can carry');
  assert.match(sent.url, /anthropic/);
  assert.equal(sent.body.temperature, 0.1, 'as steady as the provider allows');
  assert.match(sent.body.system, /transliterate only/);
  assert.match(sent.body.system, /JSON array/);
  assert.match(sent.body.system, /محمد=Mohamed/);
  assert.deepEqual(JSON.parse(sent.body.messages[0].content), ['محمد أحمد', 'سين', 'منى علي']);
  const short = async () => ({ ok: true, json: async () => ({ content: [{ text: '["Mohamed Ahmed"]' }] }) });
  await assert.rejects(auto.askAiForNames(config, ['محمد أحمد', 'منى علي'], short), /another length/);
});

test('names come from the cache, then the AI, then the table — and a provider that fails leaves the table to answer', async () => {
  const written = [];
  const db = {
    async query(sql, params) {
      if (/^SELECT name_ar_key/.test(sql)) return [[{ name_ar_key: 'منى علي', name_en: 'Mona Aly' }]];
      if (/^INSERT IGNORE INTO english_name_translations/.test(sql)) { written.push(params); return [{}]; }
      throw new Error(`unexpected ${sql}`);
    },
  };
  const config = { provider: 'claude', apiKey: 'stub-key-not-real', model: 'claude-stub' };
  let calls = 0;
  const ai = async () => { calls += 1; return { ok: true, json: async () => ({ content: [{ text: '["Hagar Mostafa", "z"]' }] }) }; };
  const names = await auto.englishNamesFor(db, ['منى علي', 'هاجر مصطفى', 'رحمة وائل'], { config, fetchImpl: ai });
  assert.equal(calls, 1, 'one call for the names the cache lacks');
  assert.deepEqual(Object.fromEntries([...names].map(([key, value]) => [key, value])), {
    'منى علي': { nameEn: 'Mona Aly', method: 'cache' },
    'هاجر مصطفى': { nameEn: 'Hagar Mostafa', method: 'ai' },
    'رحمة وائل': { nameEn: 'Rahma Wael', method: 'table' },
  });
  assert.deepEqual(written.map(params => params[0]), ['هاجر مصطفى'], 'only the AI\'s good answer is cached');

  const down = async () => ({ ok: false, status: 503, json: async () => ({}) });
  const fallback = await auto.englishNamesFor(db, ['هاجر مصطفى'], { config, fetchImpl: down });
  assert.deepEqual(fallback.get('هاجر مصطفى'), { nameEn: 'Hagar Mostafa', method: 'table' });
  const noAi = await auto.englishNamesFor(db, ['هاجر مصطفى'], { config: null, fetchImpl: () => { throw new Error('must not be called'); } });
  assert.equal(noAi.get('هاجر مصطفى').method, 'table');
});

test('the mark: the desk\'s spelling on the certificate is an employee\'s; the file\'s name is the system\'s only while it is still its own text', () => {
  const s = auto.nameSource;
  assert.equal(s({ certNameEn: 'Mona Ali', nameEn: 'Mona Aly', nameEnSource: 'auto', nameEnAuto: 'Mona Aly' }), 'staff');
  assert.equal(s({ nameEn: 'Mona Aly', nameEnSource: 'auto', nameEnAuto: 'Mona Aly' }), 'auto');
  assert.equal(s({ nameEn: 'Mona Ali', nameEnSource: 'auto', nameEnAuto: 'Mona Aly' }), null, 'changed by a path that did not say who — no longer the system\'s');
  assert.equal(s({ nameEn: 'Mona Ali', nameEnSource: 'staff' }), 'staff');
  assert.equal(s({ nameEn: 'Mona Ali', nameEnSource: 'client' }), 'client');
  assert.equal(s({ nameEn: 'Mona Ali', nameEnSource: null }), null, 'from before the source was kept');
  assert.equal(s({ nameEn: null, requestNameEn: 'Mona Ali', requestNameEnSource: 'client' }), 'client');
  assert.equal(s({}), null);
});
