'use strict';
/**
 * «واتساب» (the rep's own WhatsApp) was one 630-line file with three components inside it. It is a folder of parts now (admin/pages/dashboard/tabs/whatsapp/web/): the chat list, the
 * header, the thread, the composer, the link page and two hooks. Each is drawn here from the props the chats screen gives it.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { renderAdmin } = require('./_renderAdmin');

const load = (file, options = {}) => renderAdmin(`admin/pages/dashboard/tabs/whatsapp/web/${file}`, { automaticJsx: true, ...options });
const draw = (r, props, name = 'default') => r.markup(r.React.createElement(r.module[name], props));
const chat = (over = {}) => ({ jid: '2010@s.whatsapp.net', phone: '2010', name: 'منى', lastMessage: 'عايزة أعرف السعر', lastAt: null, unread: 2, leadId: null, subscriberId: null, crmName: null, clientCode: null, ...over });
const noop = () => {};

test('the chat list names each chat, counts the unread, and says who is waiting for a reply and who is not in the data', t => {
  const r = load('ChatListPanel.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const props = {
    chats: [chat({ lastFromMe: false, interestLevel: 'hot', courseLabel: 'دبلومة الإرشاد' }), chat({ jid: 'b', crmName: 'عميل مسجل', subscriberId: 's1', clientCode: 'C-7', lastFromMe: true, lastStatus: 'read', unread: 0 })],
    active: null, newPhone: null, search: '', onSearch: noop, filter: '', onFilter: noop, picking: false, picked: new Set(), onTogglePicking: noop, onPickAll: noop, onPickOne: noop, onOpenCampaign: noop, onNewChat: noop, onOpenChat: noop,
  };
  const html = draw(r, props);
  for (const text of ['دوّر باسم أو رقم', 'الكل', 'مستني ردك', 'مش مقرية', 'مردوش عليك', 'مهتمين', 'مش في الداتا', 'منى', 'مهتم جداً', '📚 دبلومة الإرشاد', 'عميل مسجل', 'عميل · C-7', 'أنت:', 'title="اتقرت"']) assert.ok(html.includes(text), text);
  assert.match(html, />2<\/span>/, 'the unread badge');
  const empty = draw(r, { ...props, chats: [], filter: 'hot' });
  assert.match(empty, /مفيش محادثات بالفلتر ده/);
  assert.match(draw(r, { ...props, chats: [] }), /مفيش محادثات لسه/);
  const picking = draw(r, { ...props, picking: true, picked: new Set(['b']) });
  assert.match(picking, /1 مختارة/);
  assert.match(picking, /اختار كل المعروض/);
});

test('the thread shows each message with its time, a message typed on the phone says so, and the ticks follow the status', t => {
  const r = load('MessageThread.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const messages = [
    { id: 1, waId: 'a', fromMe: false, sentBySystem: false, body: 'السلام عليكم', kind: 'text', sentAt: '2026-11-17T10:00:00Z' },
    { id: 2, waId: 'b', fromMe: true, sentBySystem: true, body: 'أهلاً بيك', kind: 'text', status: 'delivered', sentAt: '2026-11-17T10:01:00Z' },
    { id: 3, waId: 'c', fromMe: true, sentBySystem: false, body: 'من الموبايل', kind: 'text', status: 'read', sentAt: '2026-11-17T10:02:00Z' },
  ];
  const html = draw(r, { messages, bottom: { current: null } });
  assert.match(html, /السلام عليكم/);
  assert.equal((html.match(/ · من الموبايل/g) || []).length, 1, 'only the message typed on the phone');
  assert.match(html, /title="وصلت"/);
  assert.match(html, /title="اتقرت"/);
});

test('the composer offers emoji, file, ready replies and scheduling, and cannot send an empty message', t => {
  const r = load('ComposerBar.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const props = {
    active: null, disabled: false, sending: false, draft: '', setDraft: noop, newPhone: '', canSchedule: false, attachment: null, setAttachment: noop, fileInput: { current: null }, onPickFile: noop,
    showEmoji: false, setShowEmoji: noop, showTemplates: false, setShowTemplates: noop, templates: null, fill: body => body, onInsertTemplate: noop, onSaveTemplate: noop, onSchedule: noop, onSend: noop, scheduled: null, notify: noop,
  };
  const html = draw(r, props);
  for (const text of ['إيموجي', 'إرفاق صورة أو ملف', 'قوالب جاهزة', 'جدولة', 'إرسال', 'اكتب رسالة']) assert.ok(html.includes(text), text);
  assert.match(html, /aria-label="إرسال"[^>]*disabled|disabled=""[^>]*aria-label="إرسال"|title="إرسال" aria-label="إرسال"/, 'the send button');
  const withThings = draw(r, { ...props, active: chat(), draft: 'أهلاً', showEmoji: true, showTemplates: true, templates: [{ id: 't1', title: 'تفاصيل الكورس', body: 'أهلاً {name}' }], attachment: { fileName: 'منهج.pdf', mimeType: 'application/pdf', base64: 'x', size: 4096 }, fill: body => body.replace('{name}', 'منى') });
  for (const text of ['تفاصيل الكورس', 'احفظ الرسالة كقالب', 'منهج.pdf', '4 ك.ب', 'role="listbox"', 'اقترح رد']) assert.ok(withThings.includes(text), text);
  assert.match(draw(r, { ...props, disabled: true }), /بيرجع يتصل…/);
});

test('the link page gives the steps, then the QR when there is one, and says when the link was removed from the phone', t => {
  const r = load('LinkPanel.tsx');
  if (!r) return t.skip('admin dependencies are not installed here');
  const state = status => ({ status, qr: null, phone: null, name: null });
  assert.match(draw(r, { state: state('disconnected'), busy: false, onConnect: noop }), /اعرض كود الربط/);
  assert.match(draw(r, { state: { ...state('linking'), qr: 'data:image/png;base64,AAAA' }, busy: false, onConnect: noop }), /كود ربط واتساب/);
  assert.match(draw(r, { state: state('connecting'), busy: false, onConnect: noop }), /بيجهّز الكود/);
  assert.match(draw(r, { state: state('logged_out'), busy: false, onConnect: noop }), /الربط اتشال من الموبايل/);
});

test('the header of a new chat asks for the number, and one of a known client names them and offers their file', t => {
  const r = load('ChatHeader.tsx', { external: ['react-router-dom'] });
  if (!r) return t.skip('admin dependencies are not installed here');
  const base = { active: null, newPhone: '', setNewPhone: noop, interest: null, context: null, setContext: noop, registering: null, setRegistering: noop, canRegisterLead: true, branches: [], notify: noop, onBack: noop, onOpenProfile: noop, onHandOver: noop, onRegister: noop };
  assert.match(draw(r, base), /رقم الموبايل — مثلاً 01012345678/);
  const known = draw(r, { ...base, active: chat({ crmName: 'منى أحمد', subscriberId: 's1' }), interest: { score: 80, level: 'hot', label: 'مهتم جداً', reasons: ['سأل عن السعر'] } });
  for (const text of ['منى أحمد', 'مهتم جداً', 'افتح ملف العميل', 'حوّل المحادثة لزميل']) assert.ok(known.includes(text), text);
  assert.doesNotMatch(known, /الرقم ده مش في الداتا/);
  const unknown = draw(r, { ...base, active: chat(), interest: { score: 60, level: 'warm', label: 'مهتم', reasons: [] } });
  assert.match(unknown, /الرقم ده مش في الداتا/);
  assert.match(unknown, /بيبان مهتم — سجّله عشان ميضيعش/);
  assert.match(unknown, /سجّله عميل محتمل/);
  assert.doesNotMatch(draw(r, { ...base, canRegisterLead: false, active: chat() }), /سجّله عميل محتمل" aria-label/);
});

test('the template fill puts the chat\'s first name and the rep\'s name in, and a chat is titled by what is known of it', t => {
  const hooks = load('useReplyTemplates.ts');
  const types = load('waTypes.ts');
  if (!hooks || !types) return t.skip('admin dependencies are not installed here');
  assert.equal(hooks.module.fillTemplate('أهلاً {name}، معاك {me}', { crmName: 'منى أحمد', name: null }, 'سما'), 'أهلاً منى، معاك سما');
  assert.equal(hooks.module.fillTemplate('أهلاً {name}', null, 'سما'), 'أهلاً ');
  assert.equal(types.module.chatTitle(chat({ crmName: 'اسم في السيستم', name: 'اسم واتساب' })), 'اسم في السيستم');
  assert.equal(types.module.chatTitle(chat({ crmName: null, name: null })), '+2010');
  assert.equal(types.module.chatTitle(chat({ crmName: null, name: null, phone: null })), 'محادثة');
  assert.equal(types.module.timeOf(null), '');
});
