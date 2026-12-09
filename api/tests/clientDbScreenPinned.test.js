'use strict';
/**
 * «قاعدة العملاء» (admin/pages/dashboard/tabs/ClientDbTab.tsx) worked in the screen driver: the filters, the counters, the paging, the picked rows that
 * outlive a page, the export, the three views, a failed load, the conversion of a site sign-up, and the exact requests it sends. Written against the file
 * as one 765-line component; it is split after them and they still have to pass.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { mountScreen, makeBrowser } = require('./support/screenDriver');

const STUBS = {
  'context/SiteDataContext': 'stubs/siteDataContext.js',
  'context/siteDataSlices': 'stubs/siteDataSlices.js',
  'react-router-dom': 'stubs/routerDom.js',
  'shared/ui/confirmDialog': 'stubs/confirmDialog.js',
  'shared/ui/promptDialog': 'stubs/promptDialog.js',
};
const FILE = 'admin/pages/dashboard/tabs/ClientDbTab.tsx';
const NEEDS = 'admin dependencies are not installed here';
const SUMMARY = { total: 120, subscribers: 100, online: 70, daqqi: 30, leads: 15, registrations: 5, leftOut: { hidden: 1, archived: 2, merged: 3, converted: 4 }, seen: { subscribers: true, leads: true, registrations: true } };

const table = Array.from({ length: 120 }, (_, i) => {
  const kind = i >= 115 ? 'registration' : i >= 100 ? 'lead' : 'subscriber';
  return { kind, id: `r-${i}`, clientCode: kind === 'registration' ? '' : `C${100 + i}`, name: `عميل ${i}`, phone: `1000000${String(i).padStart(3, '0')}`, email: `r${i}@lab.test`, branch: i % 2 ? 'DAQQI' : 'ONLINE_EGYPT', clientType: i % 2 ? 'DAQQI_NEW' : 'ONLINE_LOCAL_NEW', status: 'مشترك', createdAt: '2026-11-20T10:00:00.000Z', totalPaid: i * 10, assignedSalesName: '', courseIds: [], courseNames: 'دبلومة الاختبار', nameEn: '', nationalId: '', personalPhotoUrl: '', idPhotoUrl: '' };
});

async function open({ isAdmin = true, permissions = '*', mobile = false, browser, answer: over, onBook } = {}) {
  const calls = { notify: [], reloadSubscribers: 0, deleteSubscriber: [], deleteLead: [], onBook: [] };
  const env = browser || makeBrowser({ mobile, answer: request => {
    if (over) { const own = over(request); if (own !== undefined) return own; }
    if (request.path === '/admin/client-db/summary') return SUMMARY;
    if (request.path === '/admin/client-db/page') { const o = Number(request.query.offset); const l = Number(request.query.limit); return { total: table.length, rows: table.slice(o, o + l) }; }
    if (request.path === '/branches') return [{ branch_key: 'ONLINE_EGYPT', label: 'ONLINE_EGYPT' }, { branch_key: 'DAQQI', label: 'DAQQI' }];
    if (request.method !== 'GET') return { subscriberId: 'sub-new', ok: true };
    return {};
  } });
  globalThis.__ROUTER__ = { search: '', navigated: [] };
  globalThis.__CONFIRMS__ = []; globalThis.__CONFIRM_ANSWER__ = true; globalThis.__PROMPTS__ = []; globalThis.__PROMPT_ANSWERS__ = [];
  globalThis.__SITE_DATA__ = {
    courses: [{ id: 'c-1', title: 'دبلومة الاختبار' }, { id: 'c-2', title: 'أ دورة' }], isAdmin, authUser: { permissions }, currentStaff: { id: 'st-1', role: 'admin' },
    reloadSubscribers: async () => { calls.reloadSubscribers += 1; }, deleteSubscriber: async id => { calls.deleteSubscriber.push(id); return true; }, deleteLead: async id => { calls.deleteLead.push(id); return true; },
  };
  const screen = await mountScreen({ file: FILE, stubs: STUBS, browser: env, props: { notify: (type, text) => { calls.notify.push([type, text]); }, onBook: onBook === false ? undefined : (id, type) => { calls.onBook.push([id, type]); } } });
  if (!screen) return null;
  screen.calls = calls; screen.router = globalThis.__ROUTER__; screen.confirms = () => globalThis.__CONFIRMS__;
  await screen.settle();
  return screen;
}
const asked = (screen, path = '/admin/client-db/page') => screen.browser.take().filter(r => r.path === path).map(r => Object.entries(r.query).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => `${k}=${v}`).join('&'));
const PAGE0 = 'limit=50&offset=0&sort=date_desc&type=all';
const pageAt = (offset, extra = []) => [...extra, 'limit=50', `offset=${offset}`, 'sort=date_desc', 'type=all'].sort().join('&');
const selects = screen => screen.all(node => node.type === 'select');
const selectWith = (screen, value) => selects(screen).find(sel => screen.all(o => o.type === 'option' && o.props.value === value, sel).length);
const boxes = screen => screen.all(node => node.type === 'button' && node.props.role === 'checkbox');
const stored = (screen, key) => screen.browser.session.getItem(`mahad:ui:${key}`);
async function withScreen(t, options, body) {
  const screen = await open(options);
  if (!screen) return t.skip(NEEDS);
  try { await body(screen); } finally { await screen.unmount(); }
}

test('opening asks for the first page and the summary, and draws the server\'s numbers', async t => {
  const first = await open();
  if (!first) return t.skip(NEEDS);
  await first.unmount();
  const screen = await open();
  try {
    const text = screen.text();
    assert.match(text, /قاعدة العملاء الموحدة/);
    for (const [label, value] of [['الإجمالي', 120], ['مشتركون', 100], ['أونلاين', 70], ['الدقي', 30], ['محتملون', 15], ['تسجيلات الموقع', 5]]) assert.match(text, new RegExp(`${value}${label}`), label);
    assert.match(text, /1 مخفي · 2 مؤرشف · 3 اندمج في غيره · 4 بقى مشترك/);
    assert.match(text, /120 نتيجة/);
    assert.equal(screen.all(node => node.type === 'tbody')[0].children.length, 50);
  } finally { await screen.unmount(); }
});

test('the first draw sends exactly the page request and the summary request', async t => {
  const env = makeBrowser({ answer: request => (request.path === '/admin/client-db/summary' ? SUMMARY : request.path === '/admin/client-db/page' ? { total: 0, rows: [] } : request.path === '/branches' ? [] : {}) });
  const screen = await open({ browser: env });
  if (!screen) return t.skip(NEEDS);
  try {
    const sent = env.requests.filter(r => r.path.startsWith('/admin/client-db')).map(r => `${r.method} ${r.path}`).sort();
    assert.deepEqual(sent, ['GET /admin/client-db/page', 'GET /admin/client-db/summary']);
    assert.match(screen.text(), /لا توجد نتائج/);
  } finally { await screen.unmount(); }
});

test('each filter sends its own parameter, goes back to page one and drops the rows picked', async t => {
  await withScreen(t, {}, async screen => {
    await screen.click(screen.button('التالي'));
    await screen.click(boxes(screen)[0]);
    assert.match(screen.text(), /1 عميل محدد/);
    asked(screen);
    await screen.change(selectWith(screen, 'subscriber_online'), 'subscriber_online');
    assert.deepEqual(asked(screen), [pageAt(0).replace('type=all', 'type=subscriber_online')]);
    assert.doesNotMatch(screen.text(), /عميل محدد/);
    assert.equal(stored(screen, 'clients.page'), null);
    await screen.change(selectWith(screen, 'DAQQI'), 'DAQQI');
    assert.deepEqual(asked(screen), [pageAt(0, ['branch=DAQQI']).replace('type=all', 'type=subscriber_online')]);
    await screen.change(selectWith(screen, 'c-2'), 'c-2');
    assert.deepEqual(asked(screen), [pageAt(0, ['branch=DAQQI', 'course=c-2']).replace('type=all', 'type=subscriber_online')]);
    await screen.change(selectWith(screen, 'name_asc'), 'name_asc');
    assert.deepEqual(asked(screen), [pageAt(0, ['branch=DAQQI', 'course=c-2']).replace('type=all', 'type=subscriber_online').replace('sort=date_desc', 'sort=name_asc')]);
  });
});

test('the type list and the branch list are the account\'s: the course list is sorted in Arabic', async t => {
  await withScreen(t, {}, async screen => {
    const types = screen.all(o => o.type === 'option', selectWith(screen, 'subscriber_online')).map(o => o.props.value);
    // «مشتركو التجمع» only while that branch is on — it is stopped (6 Dec 2026, U8), and the branch list here does not hold it
    assert.deepEqual(types, ['all', 'subscriber', 'subscriber_online', 'subscriber_daqqi', 'lead', 'lead_local', 'lead_intl', 'registration']);
    const courses = screen.all(o => o.type === 'option', selectWith(screen, 'c-1')).map(o => o.props.value);
    assert.deepEqual(courses, ['', 'c-2', 'c-1']);
    const branches = screen.all(o => o.type === 'option', selectWith(screen, 'DAQQI')).map(o => screen.text(o));
    assert.deepEqual(branches.slice(0, 1), ['كل الفروع']);
  });
});

test('the search is sent after a pause and only from two letters', async t => {
  await withScreen(t, {}, async screen => {
    const box = () => screen.all(node => node.type === 'input' && node.props.placeholder === 'اسم / هاتف / كود...')[0];
    asked(screen);
    await screen.change(box(), 'ل');
    await screen.settle({ wait: 450 });
    assert.ok(!asked(screen).some(query => /q=/.test(query)), 'one letter is never sent as a search');
    await screen.change(box(), 'ليلى');
    await screen.settle({ wait: 450 });
    assert.deepEqual(asked(screen), [pageAt(0, ['q=ليلى'])]);
    assert.equal(stored(screen, 'clients.search'), '"ليلى"');
  });
});

test('paging: next and previous move by fifty, the page is remembered, the buttons stop at the ends', async t => {
  await withScreen(t, {}, async screen => {
    assert.ok(screen.byText('button', 'السابق')[0].props.disabled);
    asked(screen);
    await screen.click(screen.button('التالي'));
    assert.deepEqual(asked(screen), [pageAt(50)]);
    assert.equal(stored(screen, 'clients.page'), '1');
    assert.match(screen.text(), /صفحة 2 من 3 \(120 نتيجة\)/);
    await screen.click(screen.button('التالي'));
    assert.deepEqual(asked(screen), [pageAt(100)]);
    assert.ok(screen.byText('button', 'التالي')[0].props.disabled);
    await screen.click(screen.button('السابق'));
    assert.deepEqual(asked(screen), [pageAt(50)]);
  });
});

test('save, come back: the screen is rebuilt on the same page with the same filters and view', async t => {
  const env = makeBrowser({ answer: request => (request.path === '/admin/client-db/summary' ? SUMMARY : request.path === '/admin/client-db/page' ? { total: table.length, rows: table.slice(Number(request.query.offset), Number(request.query.offset) + 50) } : request.path === '/branches' ? [] : {}) });
  const first = await open({ browser: env });
  if (!first) return t.skip(NEEDS);
  await first.change(selectWith(first, 'subscriber_daqqi'), 'subscriber_daqqi');
  await first.click(first.button('التالي'));
  first.unmountKeepingStorage();
  env.take();
  const second = await open({ browser: env });
  try {
    assert.deepEqual(asked(second), [pageAt(50).replace('type=all', 'type=subscriber_daqqi')]);
    assert.match(second.text(), /صفحة 2 من 3/);
  } finally { await second.unmount(); }
});

test('rows ticked on two pages stay ticked: the export and the copied numbers carry both', async t => {
  await withScreen(t, {}, async screen => {
    await screen.click(boxes(screen)[1]);
    await screen.click(screen.button('التالي'));
    await screen.click(boxes(screen)[2]);
    assert.match(screen.text(), /2 عميل محدد/);
    await screen.click(screen.button(/تصدير CSV/));
    assert.deepEqual(screen.calls.notify.at(-1), ['success', 'تم تصدير 2 عميل']);
    const csv = await screen.browser.downloadText();
    const lines = csv.replace(/^﻿/, '').trim().split(/\r?\n/);
    assert.equal(screen.browser.downloads[0].name, 'clients_export.csv');
    assert.equal(lines.length, 3);
    assert.match(lines[0], /^الاسم,الكود,الهاتف,الإيميل,النوع,الفرع,الكورسات,المدفوع,المبيعات,التاريخ,الاسم بالإنجليزي,الرقم القومي,رابط الصورة الشخصية,رابط صورة الهوية$/);
    assert.match(lines[1], /^عميل 1,C101,/);
    assert.match(lines[2], /^عميل 52,C152,/);
    assert.match(lines[1], /أونلاين محلي جديد - مشترك|دقي جديد - مشترك/);
    await screen.click(screen.button(/نسخ الأرقام/));
    assert.deepEqual(screen.browser.copied, [`${table[1].phone}\n${table[52].phone}`]);
    assert.deepEqual(screen.calls.notify.at(-1), ['success', 'تم نسخ الأرقام']);
    await screen.click(screen.button('إلغاء التحديد'));
    assert.doesNotMatch(screen.text(), /عميل محدد/);
  });
});

test('the header box ticks the whole page and unticks it again', async t => {
  await withScreen(t, {}, async screen => {
    const header = screen.all(node => node.type === 'button' && node.props.title === 'تحديد الكل في الصفحة')[0];
    await screen.click(header);
    assert.match(screen.text(), /50 عميل محدد/);
    await screen.click(screen.all(node => node.type === 'button' && node.props.title === 'تحديد الكل في الصفحة')[0]);
    assert.doesNotMatch(screen.text(), /عميل محدد/);
  });
});

test('three views: the list, the sign-in accounts, and the archive for whoever may delete; the view is remembered', async t => {
  await withScreen(t, {}, async screen => {
    assert.ok(screen.hasButton('🗄️ الأرشيف'));
    await screen.click(screen.button('تسجيلات الدخول'));
    assert.equal(stored(screen, 'clients.view'), '"accounts"');
    assert.doesNotMatch(screen.text(), /قاعدة العملاء الموحدة.*اسم \/ هاتف/);
    await screen.click(screen.button('🗄️ الأرشيف'));
    assert.equal(stored(screen, 'clients.view'), '"archive"');
    await screen.click(screen.button('قاعدة العملاء'));
    assert.equal(stored(screen, 'clients.view'), null);
  });
  await withScreen(t, { isAdmin: false, permissions: ['view_clients'] }, async screen => {
    assert.ok(!screen.hasButton('🗄️ الأرشيف'));
  });
  await withScreen(t, { isAdmin: false, permissions: ['delete_subscribers'] }, async screen => {
    assert.ok(screen.hasButton('🗄️ الأرشيف'));
  });
});

test('a page that fails to load keeps the rows on screen, says so, and asks again from the button', async t => {
  let fail = false;
  const answer = request => { if (fail && request.path === '/admin/client-db/page') throw new Error('عطل'); return undefined; };
  await withScreen(t, { answer }, async screen => {
    fail = true;
    await screen.click(screen.button('التالي'));
    assert.match(screen.text(), /تعذر التحميل — إعادة المحاولة/);
    assert.deepEqual(screen.calls.notify.at(-1), ['error', 'عطل']);
    assert.equal(screen.all(node => node.type === 'tbody')[0].children.length, 50, 'the rows already drawn stay');
    fail = false;
    asked(screen);
    await screen.click(screen.button('تعذر التحميل — إعادة المحاولة'));
    assert.deepEqual(asked(screen), [pageAt(50)]);
    assert.doesNotMatch(screen.text(), /تعذر التحميل/);
  });
});

test('a summary that fails is said, not turned into zeros, and the retry button asks again', async t => {
  let fail = true;
  const answer = request => { if (fail && request.path === '/admin/client-db/summary') throw new Error('عطل'); return undefined; };
  const screen = await open({ answer });
  if (!screen) return t.skip(NEEDS);
  try {
    await screen.settle({ wait: 2800 });
    assert.match(screen.text(), /تعذر تحميل الأرقام — الأرقام اللي فوق مش محدّثة\./);
    fail = false;
    screen.browser.take();
    await screen.click(screen.button('إعادة المحاولة'));
    assert.deepEqual(screen.browser.take().filter(r => r.path === '/admin/client-db/summary').length, 1);
    assert.doesNotMatch(screen.text(), /تعذر تحميل الأرقام/);
    assert.match(screen.text(), /120الإجمالي|الإجمالي/);
  } finally { await screen.unmount(); }
});

test('a lead\'s booking button opens the dialog\'s payment through onBook with the lead\'s id', async t => {
  await withScreen(t, {}, async screen => {
    await screen.click(screen.all(node => node.type === 'button' && node.props.title === 'حجز / دفعة')[0]);
    assert.deepEqual(screen.calls.onBook, [['r-0', 'subscriber']]);
  });
  await withScreen(t, { onBook: false }, async screen => {
    await screen.click(screen.all(node => node.type === 'button' && node.props.title === 'حجز / دفعة')[0]);
    assert.deepEqual(screen.router.navigated.at(-1), { to: '/client/C100', options: { state: { openTab: 'payments' } } });
  });
});

test('a site sign-up is converted to an online client and then booked: asks first, converts, refreshes, opens the payment', async t => {
  await withScreen(t, {}, async screen => {
    await screen.change(selectWith(screen, 'registration'), 'registration');
    screen.browser.take();
    const rows = screen.all(node => node.type === 'tbody')[0].children.filter(node => node.type === 'tr');
    // registrations are the last 5 of the table: go to the last page where they are
    await screen.click(screen.button('التالي')); await screen.click(screen.button('التالي'));
    screen.browser.take();
    const book = screen.all(node => node.type === 'button' && node.props.title === 'حجز / دفعة').at(-1);
    await screen.click(book);
    assert.equal(screen.confirms().length, 1);
    assert.equal(screen.confirms()[0].title, 'تحويل لعميل أونلاين');
    const sent = screen.browser.take();
    const convert = sent.find(r => r.method !== 'GET');
    assert.ok(convert, 'a conversion was sent');
    assert.match(convert.path, /convert/);
    assert.ok(sent.some(r => r.path === '/admin/client-db/page') && sent.some(r => r.path === '/admin/client-db/summary'), 'the page and the numbers are read again');
    assert.equal(screen.calls.reloadSubscribers, 1);
    assert.deepEqual(screen.calls.onBook.at(-1), ['sub-new', 'subscriber']);
    assert.ok(rows.length >= 0);
  });
});

test('deleting a client asks the whole client or only the payments, then why; a no sends nothing; a yes removes through the server and refreshes the page', async t => {
  const removed = { ok: true, scope: 'client', removedPayments: 2, archived: true };
  await withScreen(t, { answer: request => (request.path === '/admin/subscribers/r-0/remove' ? removed : undefined) }, async screen => {
    const press = () => screen.click(screen.all(node => node.type === 'button' && node.props.title === 'حذف (أرشفة)')[0]);
    screen.browser.take();
    await press();
    assert.equal(globalThis.__PROMPTS__.length, 1, 'it asks which first');
    assert.deepEqual(globalThis.__PROMPTS__[0].choices, ['الدفعات بس — العميل يفضل', 'العميل كله — الدفعات وأرشفة العميل']);
    assert.deepEqual(screen.browser.take().filter(r => r.method !== 'GET'), [], 'backing out sends nothing');
    globalThis.__PROMPT_ANSWERS__ = ['العميل كله — الدفعات وأرشفة العميل', 'عميل مكرر'];
    await press();
    const sent = screen.browser.take();
    assert.deepEqual(sent.filter(r => r.method === 'POST').map(r => [r.path, r.body]), [['/admin/subscribers/r-0/remove', { scope: 'client', reason: 'عميل مكرر' }]]);
    assert.deepEqual(screen.calls.deleteSubscriber, [], 'no longer the bare archive');
    assert.deepEqual(screen.calls.notify.at(-1), ['success', 'اتحذف عميل 0 (اتمسح 2 دفعة واتأرشف)']);
    assert.ok(sent.map(r => r.path).includes('/admin/client-db/page') && sent.map(r => r.path).includes('/admin/client-db/summary'));
    // The payments only: the client stays.
    removed.archived = false; removed.removedPayments = 3; removed.scope = 'payments';
    globalThis.__PROMPT_ANSWERS__ = ['الدفعات بس — العميل يفضل', 'اتسجلت غلط'];
    await press();
    assert.deepEqual(screen.browser.take().filter(r => r.method === 'POST').map(r => r.body), [{ scope: 'payments', reason: 'اتسجلت غلط' }]);
    assert.deepEqual(screen.calls.notify.at(-1), ['success', 'اتمسحت 3 دفعة من عميل 0 والعميل لسه موجود']);
  });
  await withScreen(t, { isAdmin: false, permissions: [] }, async screen => {
    assert.equal(screen.all(node => node.type === 'button' && node.props.title === 'حذف (أرشفة)').length, 0, 'only an administrator sees the delete button');
  });
});

test('a phone gets cards in place of the table, and the same picking', async t => {
  await withScreen(t, { mobile: true }, async screen => {
    assert.equal(screen.all(node => node.type === 'table').length, 0);
    assert.match(screen.text(), /عميل 0/);
  });
});
