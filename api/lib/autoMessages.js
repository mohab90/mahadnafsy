'use strict';

/**
 * «الإرسال التلقائي» as a list of automatic messages (23 Nov 2026). One tenant setting, 'whatsapp_senders', holds the two company
 * numbers (customer service, Dokki) and the list `messages`; each message has a name, the event that triggers it, whom it is for,
 * the number it goes from, and one or more templates. The old shape (`paymentConfirmed: { enabled, template, onlineNewTemplate }`)
 * is read as the first message of the list, so nothing changes on the day this is deployed.
 *
 * Which message an event uses: among the enabled messages of that trigger that are for this client's branch, one made for the
 * client's side (Dokki / online) wins over one for everybody, then the first in the list. Within it, a trigger with several
 * templates for the same variant rotates them — chosen by the event's own key, so a retry or a second look lands on the same one.
 * A trigger with no message at all keeps what the code always sent.
 */

const { createHash } = require('crypto');

const SETTING = 'whatsapp_senders';
const VERSION = 2;
const PAYMENT_MESSAGE_ID = 'payment-confirmed';
const SENDERS = Object.freeze(['branch', 'customerService', 'dokki']);
const AUDIENCES = Object.freeze(['all', 'dokki', 'online']);
const MAX_MESSAGES = 30;
const MAX_TEMPLATES = 10;
const ACTIVATION_DAYS = 7;

const SIGN = '— معهد الدراسات النفسية';
const TRIGGERS = Object.freeze({
  payment_confirmed: {
    label: 'تأكيد دفعة', hint: 'أول ما دفعة العميل تتأكد. عميل الأونلاين الجديد بيوصله كمان رابط تفعيل حسابه.',
    variants: [
      {
        key: 'confirmed', label: 'الرسالة العادية', placeholders: ['الاسم', 'المبلغ', 'الكورس'],
        text: 'أهلاً {الاسم} 👋\nدفعتك {المبلغ} لـ«{الكورس}» اتأكدت ✅\nشكراً لثقتك في معهد الدراسات النفسية.',
      },
      {
        key: 'onlineNew', label: 'عميل أونلاين جديد (برابط تفعيل)', placeholders: ['الاسم', 'الكورس', 'الرابط', 'الأيام'],
        text: 'أهلاً {الاسم} 👋\nدفعتك لـ«{الكورس}» اتأكدت ✅\nفعّل حسابك على موقع المعهد من رابط التفعيل الخاص بيك:\n{الرابط}\n1️⃣ اكتب إيميلك\n2️⃣ هيوصلك كود على الإيميل، اكتبه في الصفحة\n3️⃣ اختار كلمة السر بتاعتك واحفظها كويس\nوبعدها هتدخل على حسابك على طول وتلاقي كورساتك قدامك.\nالرابط ليك انت بس، وصالح {الأيام} أيام.',
      },
    ],
  },
  // «نخلي في رساله ثابته مع كل حجز اونلاين جديد نبعتله رساله ترحيبيه وفيها لينك الموقع … لينك مخصص له بمجرد الدخول يدخل علي صفحه الكورس بتاعه … وتعرفه دفع
  // كام من اجمالي الكورس كام» (the owner, 4 Dec 2026): the client's first confirmed payment for an online course. It takes the place of «تأكيد دفعة» for that payment.
  online_welcome: {
    label: 'ترحيب بحجز أونلاين جديد', hint: 'أول دفعة تتأكد لعميل أونلاين في كورس جديد: ترحيب ورابط خاص بيه يفتح صفحة الكورس، والمدفوع من إجمالي الكورس.',
    variants: [
      {
        key: 'newAccount', label: 'عميل لسه ماعندوش حساب (برابط تفعيل)', placeholders: ['الاسم', 'الكورس', 'المدفوع', 'الإجمالي', 'المتبقي', 'الرابط', 'الأيام'],
        text: `أهلاً بيك يا {الاسم} في معهد الدراسات النفسية 🌿
حجزك في «{الكورس}» اتأكد ✅
دفعت {المدفوع} من إجمالي {الإجمالي}{المتبقي}.

فعّل حسابك على الموقع من رابط التفعيل الخاص بيك:
{الرابط}
1️⃣ اكتب إيميلك
2️⃣ هيوصلك كود على الإيميل، اكتبه في الصفحة
3️⃣ اختار كلمة السر بتاعتك واحفظها كويس
وبعدها هتدخل على حسابك على طول وتلاقي كورساتك قدامك.
الرابط ليك انت بس، وصالح {الأيام} أيام.
${SIGN}`,
      },
      {
        key: 'hasAccount', label: 'عميل عنده حساب على الموقع (برابط تفعيل)', placeholders: ['الاسم', 'الكورس', 'المدفوع', 'الإجمالي', 'المتبقي', 'الرابط', 'الأيام'],
        text: `أهلاً بيك يا {الاسم} في معهد الدراسات النفسية 🌿
حجزك في «{الكورس}» اتأكد ✅
دفعت {المدفوع} من إجمالي {الإجمالي}{المتبقي}.

فعّل حسابك على الموقع من رابط التفعيل الخاص بيك (حسابك القديم بنفس كورساته):
{الرابط}
1️⃣ اكتب إيميلك
2️⃣ هيوصلك كود على الإيميل، اكتبه في الصفحة
3️⃣ اختار كلمة السر بتاعتك واحفظها كويس
وبعدها هتدخل على حسابك على طول وتلاقي كورساتك قدامك.
الرابط ليك انت بس، وصالح {الأيام} أيام.
${SIGN}`,
      },
    ],
  },
  live_announce: {
    label: 'إعلان لايف', hint: 'أول ما يتعلن لايف لعملاء الكورس.',
    variants: [{
      key: 'main', label: 'الرسالة', placeholders: ['الاسم', 'اللايف', 'المحاضر', 'الموعد', 'الرابط'],
      text: `أهلاً {الاسم} 👋\nفي لايف قريب «{اللايف}» مع {المحاضر}\nالموعد: {الموعد}\nرابط الدخول الخاص بيك: {الرابط}\n${SIGN}`,
    }],
  },
  live_reminder: {
    label: 'تذكير باللايف', hint: 'قبل اللايف بساعتين.',
    variants: [{
      key: 'main', label: 'الرسالة', placeholders: ['الاسم', 'اللايف', 'المحاضر', 'الموعد', 'الرابط'],
      text: '⏰ اللايف «{اللايف}» مع {المحاضر} بعد ساعتين\nادخل من هنا: {الرابط}',
    }],
  },
  live_cancel: {
    label: 'إلغاء لايف', hint: 'لما لايف اتعلن عنه يتلغى.',
    variants: [{
      key: 'main', label: 'الرسالة', placeholders: ['الاسم', 'اللايف', 'المحاضر', 'الموعد', 'السبب'],
      text: `أهلاً {الاسم} 👋\nاللايف «{اللايف}» مع {المحاضر} ({الموعد}) اتلغى{السبب}.\nهنبلغك بالميعاد الجديد أول ما يتحدد.\n${SIGN}`,
    }],
  },
  installment_reminder: {
    label: 'تذكير بقسط', hint: 'قبل ميعاد القسط بـ3 أيام.',
    variants: [{
      key: 'main', label: 'الرسالة', placeholders: ['الاسم', 'المبلغ', 'الكورس', 'الاستحقاق'],
      text: '⏰ أهلاً {الاسم}، تذكير: عليك قسط {المبلغ} مستحق بعد 3 أيام ({الاستحقاق}) - {الكورس}.\nيرجى التواصل معنا لتسوية الدفع. — معهد الدراسات النفسية',
    }],
  },
});

/** Sample values for the screen's preview, per placeholder. */
const SAMPLE_VALUES = Object.freeze({
  'الاسم': 'أحمد', 'المبلغ': '1,500 ج.م', 'الكورس': 'دبلومة الإرشاد الأسري', 'الرابط': 'https://mahadnafsy.com/activate?t=مثال', 'الكود': '482913',
  'الأيام': ACTIVATION_DAYS, 'اللايف': 'مدخل إلى العلاج المعرفي', 'المحاضر': 'د. منى', 'الموعد': 'الأحد 30 نوفمبر، 8:00 م',
  'السبب': ' — ظرف طارئ', 'الاستحقاق': '2026-12-01', 'المدفوع': '1,500 ج.م', 'الإجمالي': '4,500 ج.م', 'المتبقي': '، والمتبقي 3,000 ج.م',
});

/** The old two-template defaults, still exported under the names the payment code and its tests know. */
const DEFAULT_TEMPLATES = Object.freeze({
  confirmed: TRIGGERS.payment_confirmed.variants[0].text,
  onlineNew: TRIGGERS.payment_confirmed.variants[1].text,
});

const variantOf = (trigger, key) => TRIGGERS[trigger].variants.find(variant => variant.key === key) || TRIGGERS[trigger].variants[0];
const text = (input, fallback = '') => (typeof input === 'string' && input.trim() ? input.trim().slice(0, 1500) : fallback);

function cleanTemplate(raw, trigger, seed) {
  const body = text(raw?.text);
  if (!body) return null;
  return { id: String(raw?.id || `t-${seed}`).slice(0, 40), variant: variantOf(trigger, raw?.variant).key, text: body };
}

function cleanMessage(raw, index) {
  if (!raw || typeof raw !== 'object' || !TRIGGERS[raw.trigger]) return null;
  const trigger = raw.trigger;
  const templates = (Array.isArray(raw.templates) ? raw.templates : []).map((item, at) => cleanTemplate(item, trigger, `${index}-${at}`)).filter(Boolean).slice(0, MAX_TEMPLATES);
  return {
    id: String(raw.id || `m-${index}`).slice(0, 40),
    name: text(raw.name, TRIGGERS[trigger].label).slice(0, 80),
    trigger,
    enabled: raw.enabled === true,
    audience: AUDIENCES.includes(raw.audience) ? raw.audience : 'all',
    sender: SENDERS.includes(raw.sender) ? raw.sender : 'branch',
    templates,
  };
}

/** The built-in payment message, from the old fields when they are there. */
function paymentMessageFrom(legacy) {
  const old = legacy && typeof legacy === 'object' ? legacy : {};
  return {
    id: PAYMENT_MESSAGE_ID, name: TRIGGERS.payment_confirmed.label, trigger: 'payment_confirmed', enabled: old.enabled === true, audience: 'all', sender: 'branch',
    templates: [
      { id: 'confirmed', variant: 'confirmed', text: text(old.template, DEFAULT_TEMPLATES.confirmed) },
      { id: 'onlineNew', variant: 'onlineNew', text: text(old.onlineNewTemplate, DEFAULT_TEMPLATES.onlineNew) },
    ],
  };
}

/** The saved choice, in the current shape, from either shape. */
function sendersOf(saved) {
  const value = saved && typeof saved === 'object' ? saved : {};
  let messages = Array.isArray(value.messages) ? value.messages.map(cleanMessage).filter(Boolean).slice(0, MAX_MESSAGES) : [];
  // One built-in payment message, always first, never missing: the old fields are read into it, a list that lost it gets it back off.
  const builtin = messages.find(message => message.id === PAYMENT_MESSAGE_ID && message.trigger === 'payment_confirmed');
  messages = messages.filter(message => message !== builtin && message.id !== PAYMENT_MESSAGE_ID);
  messages.unshift(builtin ? { ...builtin, name: builtin.name || TRIGGERS.payment_confirmed.label } : paymentMessageFrom(Array.isArray(value.messages) ? null : value.paymentConfirmed));
  const seen = new Set();
  for (const message of messages) {
    while (seen.has(message.id)) message.id = `${message.id.slice(0, 34)}-${seen.size}`;
    seen.add(message.id);
  }
  return {
    version: VERSION,
    customerServiceChannelId: value.customerServiceChannelId ? String(value.customerServiceChannelId) : null,
    dokkiChannelId: value.dokkiChannelId ? String(value.dokkiChannelId) : null,
    messages,
  };
}

/** Which number writes to this client: Dokki's to a Dokki client, customer service's to anyone else (null: the default channel). */
const senderFor = (senders, branch) => (String(branch || '').toUpperCase() === 'DAQQI' ? senders.dokkiChannelId : senders.customerServiceChannelId);

/** The channel a message goes from: the number it names, or the client's branch's. */
function channelOf(senders, message, branch) {
  if (message.sender === 'dokki') return senders.dokkiChannelId;
  if (message.sender === 'customerService') return senders.customerServiceChannelId;
  return senderFor(senders, branch);
}

const sideOf = branch => (String(branch || '').toUpperCase() === 'DAQQI' ? 'dokki' : String(branch || '').toUpperCase().startsWith('ONLINE') ? 'online' : 'other');
const isForClient = (message, branch) => message.audience === 'all' || message.audience === sideOf(branch);

/** {الاسم}, {الكورس}, … filled in; an unknown one is left as written. */
const fill = (template, values) => String(template).replace(/\{([^{}]{1,20})\}/g, (whole, key) => (values[key] != null ? String(values[key]) : whole));

const rotationIndex = (key, size) => (size <= 1 ? 0 : createHash('sha1').update(String(key)).digest().readUInt32BE(0) % size);

/** The template a message uses for this event: its own for the variant (rotated when there are several), else the built-in wording. */
function templateOf(message, trigger, variant, key) {
  const own = message.templates.filter(template => template.variant === variant);
  return own.length ? own[rotationIndex(key, own.length)].text : variantOf(trigger, variant).text;
}

/**
 * What to do for one event: { message } of the list that applies, 'off' when only a switched-off message covers this client, or 'none'
 * when no message of that trigger covers this client (the code's own wording then stands).
 */
function messageFor(senders, trigger, branch) {
  const covering = senders.messages.filter(message => message.trigger === trigger && isForClient(message, branch));
  const on = covering.filter(message => message.enabled);
  if (on.length) return { message: on.find(message => message.audience !== 'all') || on[0] };
  return covering.length ? { off: true } : { none: true };
}

/**
 * The text and the number of one automatic message, or { skip: true } when the list says it is off (or, with no `legacy`, says nothing).
 * `legacy` is what the code sends when no message of the list covers the client: { message, channelId }.
 */
function composeFor(senders, trigger, { branch, variant = 'main', values, key, legacy = null }) {
  const found = messageFor(senders, trigger, branch);
  if (found.off) return { skip: true, reason: 'off' };
  if (found.none) return legacy ? { message: legacy.message, channelId: legacy.channelId ?? null } : { skip: true, reason: 'none' };
  return { message: fill(templateOf(found.message, trigger, variant, key), values), channelId: channelOf(senders, found.message, branch) };
}

const moneyText = (amount, currency) => `${Number(amount).toLocaleString('en-US')} ${({ SAR: 'ر.س', USD: '$' })[String(currency || 'EGP').toUpperCase()] || 'ج.م'}`;
const firstName = name => String(name || '').trim().split(/\s+/)[0] || 'حضرتك';

/** What the screen needs to draw the editor: each trigger with its variants, placeholders and built-in wording. */
const triggerCatalog = () => Object.fromEntries(Object.entries(TRIGGERS).map(([key, trigger]) => [key, {
  label: trigger.label, hint: trigger.hint, variants: trigger.variants.map(variant => ({ key: variant.key, label: variant.label, placeholders: variant.placeholders, text: variant.text })),
}]));

module.exports = {
  SETTING, VERSION, PAYMENT_MESSAGE_ID, SENDERS, AUDIENCES, ACTIVATION_DAYS, MAX_MESSAGES, TRIGGERS, SAMPLE_VALUES, DEFAULT_TEMPLATES,
  sendersOf, senderFor, channelOf, messageFor, composeFor, templateOf, fill, moneyText, firstName, triggerCatalog, rotationIndex,
};
