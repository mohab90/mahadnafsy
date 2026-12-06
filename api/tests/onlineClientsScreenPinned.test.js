'use strict';
/**
 * «العملاء الأونلاين» and «عملاء الدقي» (admin/pages/dashboard/tabs/OnlineClientsTab.tsx), worked the way a person works them, in the screen driver
 * (tests/support/screenDriver.js): the filters, the counters, the paging, a save on page 3, the dialogs, and the exact requests each of them sends. These
 * tests were written against the file as one 900-line component and pin what it does; the file is split into hooks and components after them, and they
 * still have to pass.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openClients, filterSelect, listRequests } = require('./support/onlineClientsHarness');
const { makeBrowser } = require('./support/screenDriver');
const { makeClients, pagedAnswer } = require('./support/clientListFixtures');

const FIRST = '/staff/subscribers?limit=50&offset=0&paged=1&view=active';
const listAt = (offset, extra = '', view = 'active', limit = 50) => `/staff/subscribers?${[...extra.split('&').filter(Boolean), `limit=${limit}`, `offset=${offset}`, 'paged=1', `view=${view}`].sort().join('&')}`;
const NEEDS = 'admin dependencies are not installed here';

async function withScreen(t, options, body) {
  const screen = await openClients(options);
  if (!screen) return t.skip(NEEDS);
  try { await body(screen); } finally { await screen.unmount(); }
}
const pageButton = (screen, n) => screen.button(new RegExp(`^${n}$`));
const rowsOnScreen = screen => screen.all(node => node.type === 'tbody').flatMap(body => body.children.filter(node => node.type === 'tr'));
const storedPage = (screen, tab = 'online_clients') => screen.browser.session.getItem(`mahad:ui:clients.${tab}.page`);
const CRM_CHANGED = 'crm-data-changed';

test('opening the screen asks the server for the first page of the active clients and draws the server\'s rows, figures and counts', async t => {
  await withScreen(t, {}, async screen => {
    const asked = [];
    // the first draw already happened inside openClients: reopen to see its requests
    await screen.unmount();
    const again = await openClients({});
    try {
      asked.push(...listRequests(again));
      assert.deepEqual(asked, [FIRST]);
      assert.equal(rowsOnScreen(again).length, 50);
      const text = again.text();
      assert.match(text, /النشطين 140/);
      assert.match(text, /المنتهين 3/);
      assert.match(text, /المتوقفين 2/);
      assert.match(text, /المستردين 1/);
      assert.match(text, /محلي 140/);
      assert.match(text, /🔴 متابعات فات ميعادها 7/);
      assert.match(text, /🟡 متابعات النهاردة 2/);
      assert.match(text, /📅 بكرة 1/);
      assert.match(text, /140 مطابق/);
      assert.match(text, /تحصيل اليوم/);
    } finally { await again.unmount(); }
  });
});

test('every filter sends its own parameter, goes back to page one, and leaves the parameter out when it is put back', async t => {
  const cases = [
    ['has_remaining', 'remaining=has_remaining&', ''],
    ['paid', 'remaining=paid&', ''],
    ['__none__', 'collector=__none__&', ''],
    ['due', 'follow=due&', ''],
    ['overdue', 'follow=overdue&', ''],
    ['active_new', 'status=active_new&', ''],
    ['has_cert', 'cert=has_cert&', ''],
    ['no_cert', 'cert=no_cert&', ''],
    ['c-1', 'course=c-1&', ''],
  ];
  for (const [value, param] of cases) {
    await withScreen(t, {}, async screen => {
      await screen.click(pageButton(screen, 3));
      assert.equal(storedPage(screen), '3');
      listRequests(screen);
      await screen.change(filterSelect(screen, value), value);
      assert.deepEqual(listRequests(screen), [listAt(0, param)], `filter ${value}`);
      assert.equal(storedPage(screen), null, 'page one is not remembered');
      const select = filterSelect(screen, value);
      await screen.change(select, select.props.value === value && ['has_remaining', 'paid', 'has_cert', 'no_cert'].includes(value) ? 'all' : '');
      assert.deepEqual(listRequests(screen), [FIRST], `filter ${value} put back`);
    });
  }
});

test('the date filter sends from and to; a preset is one day or a span ending today', async t => {
  await withScreen(t, {}, async screen => {
    listRequests(screen);
    const dates =screen.all(node => node.type === 'select').find(sel => screen.all(o => o.type === 'option' && o.props.value === 'yesterday', sel).length);
    await screen.change(dates, 'today');
    const [today] = listRequests(screen);
    const match = /from=(\d{4}-\d{2}-\d{2})&limit=50&offset=0&paged=1&to=(\d{4}-\d{2}-\d{2})&view=active/.exec(today);
    assert.ok(match, today);
    assert.equal(match[1], match[2], 'today is one day');
    await screen.change(dates, '7');
    const [week] = listRequests(screen);
    const span = /from=(\d{4}-\d{2}-\d{2})&limit=50&offset=0&paged=1&to=(\d{4}-\d{2}-\d{2})&view=active/.exec(week);
    assert.ok(span, week);
    assert.equal(span[2], match[2], 'ends today');
    assert.equal((Date.parse(span[2]) - Date.parse(span[1])) / 86400000, 6, 'seven days including today');
    await screen.change(dates, '');
    assert.deepEqual(listRequests(screen), [FIRST]);
  });
});

test('typing in the search waits for a pause, then asks for the text from page one', async t => {
  await withScreen(t, {}, async screen => {
    await screen.click(pageButton(screen, 2));
    listRequests(screen);
    const box = screen.all(node => node.type === 'input' && node.props.placeholder === 'بحث اسم / هاتف...')[0];
    await screen.change(box, 'ليلى');
    await screen.settle({ wait: 450 });
    assert.equal(listRequests(screen).at(-1), listAt(0, 'q=ليلى&'), 'the text is sent after the pause, from page one');
    assert.equal(screen.browser.session.getItem('mahad:ui:clients.online_clients.search'), '"ليلى"');
    assert.equal(storedPage(screen), null);
    await screen.change(screen.all(node => node.type === 'input' && node.props.placeholder === 'بحث اسم / هاتف...')[0], '');
    await screen.settle({ wait: 450 });
    assert.deepEqual(listRequests(screen), [FIRST]);
  });
});

test('the follow-up counters above the table are filters: one click filters, a second click clears', async t => {
  await withScreen(t, {}, async screen => {
    listRequests(screen);
    await screen.click(screen.button(/متابعات فات ميعادها/));
    assert.deepEqual(listRequests(screen), [listAt(0, 'follow=overdue&')]);
    await screen.click(screen.button(/متابعات فات ميعادها/));
    assert.deepEqual(listRequests(screen), [FIRST]);
    await screen.click(screen.button(/متابعات النهاردة/));
    assert.deepEqual(listRequests(screen), [listAt(0, 'follow=today&')]);
    await screen.click(screen.button(/بكرة/));
    assert.deepEqual(listRequests(screen), [listAt(0, 'follow=tomorrow&')]);
  });
});

test('a link from a notification opens the table already filtered (?follow=), and the address names the open tab (?view=)', async t => {
  await withScreen(t, { search: 'follow=due' }, async screen => {
    // the first draw asked for the unfiltered page and the effect then set the filter
    const asked = listRequests(screen);
    assert.equal(asked.at(-1), listAt(0, 'follow=due&'));
  });
  await withScreen(t, { search: 'view=finished' }, async screen => {
    assert.equal(listRequests(screen).at(-1), listAt(0, '', 'finished'));
  });
  await withScreen(t, { search: 'view=not_a_tab' }, async screen => {
    assert.equal(listRequests(screen).at(-1), FIRST, 'an unknown view is the active one, not an empty table');
  });
});

test('each view tab asks for its own clients, from page one, and writes itself into the address', async t => {
  const tabs = [['🇪🇬 محلي', 'real-local'], ['🇸🇦 سعودي', 'real-saudi'], ['🌍 دولي', 'real-intl'], ['المنتهين', 'finished'], ['المتوقفين', 'paused'], ['المستردين', 'refunded'], ['🏠 محلي قديم', 'old_local']];
  await withScreen(t, {}, async screen => {
    await screen.click(pageButton(screen, 3));
    listRequests(screen);
    for (const [label, view] of tabs) {
      await screen.click(screen.button(new RegExp(`^${label.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`)));
      assert.deepEqual(listRequests(screen), [listAt(0, '', view)], label);
      assert.equal(new URLSearchParams(screen.router.search).get('view'), view);
    }
    await screen.click(screen.button(/^النشطين/));
    assert.deepEqual(listRequests(screen), [FIRST]);
  });
});

test('paging: a page number, next, previous, first and last ask for their own offset and the page is remembered', async t => {
  await withScreen(t, {}, async screen => {
    listRequests(screen);
    await screen.click(pageButton(screen, 2));
    assert.deepEqual(listRequests(screen), [listAt(50)]);
    assert.equal(storedPage(screen), '2');
    await screen.click(screen.button('›'));
    assert.deepEqual(listRequests(screen), [listAt(100)]);
    assert.ok(!screen.hasButton('›') || screen.byText('button', '›')[0].props.disabled, 'no page after the last');
    await screen.click(screen.button('‹'));
    assert.deepEqual(listRequests(screen), [listAt(50)]);
    await screen.click(screen.button('«'));
    assert.deepEqual(listRequests(screen), [FIRST]);
    assert.equal(storedPage(screen), null);
    await screen.click(screen.button('»'));
    assert.deepEqual(listRequests(screen), [listAt(100)]);
    assert.equal(storedPage(screen), '3');
  });
});

test('save on page 3 and come back: the screen is rebuilt on the same page, the same search and the same filters', async t => {
  const browser = makeBrowser({ answer: request => (request.method === 'GET' && request.path === '/staff/subscribers' ? pagedAnswer(makeClients(140), request.query) : {}) });
  const first = await openClients({ browser });
  if (!first) return t.skip(NEEDS);
  await first.click(first.button(/^النشطين/));
  await first.change(filterSelect(first, 'has_remaining'), 'has_remaining');
  await first.click(pageButton(first, 3));
  assert.equal(storedPage(first), '3');
  first.unmountKeepingStorage();
  browser.take();
  const second = await openClients({ browser });
  try {
    assert.deepEqual(listRequests(second), [listAt(100, 'remaining=has_remaining&')]);
    assert.match(second.text(), /3/);
    assert.equal(filterSelect(second, 'has_remaining').props.value, 'has_remaining');
  } finally { await second.unmount(); }
});

test('a page that is past the last one after the list shrinks goes back to the last page', async t => {
  const table = makeClients(140);
  await withScreen(t, { table }, async screen => {
    await screen.click(pageButton(screen, 3));
    listRequests(screen);
    table.length = 60; // clients deleted elsewhere
    screen.browser.window.dispatchEvent({ type: CRM_CHANGED });
    await screen.settle({ wait: 450 });
    const asked = listRequests(screen);
    assert.equal(asked[0], listAt(100));
    assert.equal(asked.at(-1), listAt(50));
    assert.equal(storedPage(screen), '2');
  });
});

test('cards ask for 24 a page, the table for 50; the choice is remembered and goes back to page one', async t => {
  await withScreen(t, {}, async screen => {
    await screen.click(pageButton(screen, 2));
    listRequests(screen);
    await screen.click(screen.button('بطاقات'));
    assert.deepEqual(listRequests(screen), ['/staff/subscribers?limit=24&offset=0&paged=1&view=active']);
    assert.equal(screen.browser.local.getItem('clients-layout'), 'cards');
    await screen.click(screen.button('جدول'));
    assert.deepEqual(listRequests(screen), [FIRST]);
    assert.equal(screen.browser.local.getItem('clients-layout'), 'table');
  });
  await withScreen(t, { mobile: true }, async screen => {
    assert.equal(listRequests(screen).at(-1), '/staff/subscribers?limit=24&offset=0&paged=1&view=active', 'a phone gets the cards unless told otherwise');
  });
});

test('the table\'s columns can be switched off and the choice applies at once', async t => {
  await withScreen(t, {}, async screen => {
    const headers = () => screen.all(node => node.type === 'th').map(node => screen.text(node));
    assert.ok(headers().includes('الشهادات'));
    await screen.click(screen.button('الأعمدة'));
    const label = screen.byText('label', /الشهادات/)[0];
    await screen.change(screen.all(node => node.type === 'input' && node.props.type === 'checkbox', label)[0], false);
    assert.ok(!headers().includes('الشهادات'));
  });
});

test('ticking rows opens the bulk bar with their count, a click on إلغاء clears it', async t => {
  await withScreen(t, {}, async screen => {
    const boxes = () => screen.all(node => node.type === 'input' && node.props.type === 'checkbox');
    await screen.change(boxes()[1], true);
    await screen.change(boxes()[2], true);
    assert.match(screen.text(), /تم تحديد 2 عميل/);
    await screen.click(screen.button('✕ إلغاء'));
    assert.doesNotMatch(screen.text(), /تم تحديد/);
    await screen.change(boxes()[0], true);
    assert.match(screen.text(), /تم تحديد 50 عميل/, 'the header box ticks the page');
  });
});

test('«وقف» / «إنهاء» on the ticked clients saves each one\'s status and says how many were done', async t => {
  await withScreen(t, {}, async screen => {
    const boxes = () => screen.all(node => node.type === 'input' && node.props.type === 'checkbox');
    await screen.change(boxes()[1], true);
    await screen.change(boxes()[2], true);
    await screen.click(screen.button('⏸ وقف'));
    assert.match(screen.text(), /هل تريد تغيير حالة 2 عميل إلى "متوقف"؟/);
    await screen.click(screen.button('تأكيد'));
    assert.deepEqual(screen.calls.updateSubscriber.map(row => [row.id, row.clientStatus]), [['sub-0001', 'paused'], ['sub-0002', 'paused']]);
    assert.deepEqual(screen.calls.notify.at(-1), ['success', '✅ تم تنفيذ الإجراء على 2 عميل']);
    assert.doesNotMatch(screen.text(), /تم تحديد/);
  });
});

test('«حذف» of one client asks first; a yes deletes it, a no leaves it', async t => {
  await withScreen(t, {}, async screen => {
    globalThis.__CONFIRM_ANSWER__ = false;
    await screen.click(screen.all(node => node.type === 'button' && node.props.title === 'حذف العميل')[0]);
    assert.deepEqual(screen.calls.deleteSubscriber, []);
    assert.equal(screen.confirms().length, 1);
    globalThis.__CONFIRM_ANSWER__ = true;
    listRequests(screen);
    await screen.click(screen.all(node => node.type === 'button' && node.props.title === 'حذف العميل')[0]);
    assert.deepEqual(screen.calls.deleteSubscriber, ['sub-0001']);
    await screen.settle({ wait: 650 });
    assert.deepEqual(listRequests(screen), [FIRST], 'the server is asked again behind the removal');
  });
});

test('«مشترك جديد» opens the account form, and its close button closes it', async t => {
  await withScreen(t, {}, async screen => {
    assert.doesNotMatch(screen.text(), /إنشاء حساب عميل أونلاين/);
    await screen.click(screen.button('مشترك جديد'));
    assert.match(screen.text(), /إنشاء حساب عميل أونلاين/);
    assert.match(screen.text(), /الكورسات والصلاحيات/);
    const close = screen.all(node => node.type === 'button' && (node.props['aria-label'] === 'إغلاق' || screen.text(node) === '✕' || screen.text(node) === 'إلغاء'))[0];
    await screen.click(close);
    assert.doesNotMatch(screen.text(), /إنشاء حساب عميل أونلاين/);
  });
});

test('a collection officer\'s «مشترك جديد» is a booking, not an account', async t => {
  await withScreen(t, { isAdmin: false, role: 'collection' }, async screen => {
    await screen.click(screen.button('مشترك جديد'));
    assert.doesNotMatch(screen.text(), /إنشاء حساب عميل أونلاين/);
    assert.match(screen.text(), /حجز/);
  });
});

test('each row button opens its own dialog and asks the server for what it shows', async t => {
  await withScreen(t, {}, async screen => {
    const row = title => screen.all(node => node.type === 'button' && node.props.title === title)[0];
    listRequests(screen);
    await screen.click(row('الأقساط'));
    assert.deepEqual(screen.browser.take().map(r => r.path), ['/admin/subscribers/sub-0001/installment-plans']);
    assert.match(screen.text(), /مفيش خطة أقساط للعميل ده/);
    await screen.unmount();
    const again = await openClients({});
    try {
      again.browser.take();
      await again.click(again.all(node => node.type === 'button' && node.props.title === 'تحويل')[0]);
      assert.match(again.text(), /🔄 تحويل العميل/);
      assert.match(again.text(), /اختر نوع التحويل/);
      await again.unmount();
      const third = await openClients({});
      try {
        third.browser.take();
        await third.click(third.all(node => node.type === 'button' && node.props.title === 'تفاصيل الكورسات والصلاحية والمدفوعات')[0]);
        assert.deepEqual(third.browser.take().map(r => r.path), ['/admin/subscribers/sub-0001/course-access']);
        await third.unmount();
        const fourth = await openClients({});
        try {
          fourth.browser.take();
          await fourth.click(fourth.all(node => node.type === 'button' && node.props.title === 'تواصل')[0]);
          assert.deepEqual(fourth.browser.take().map(r => r.path), ['/staff/subscribers/sub-0001/communications']);
          await fourth.unmount();
          const fifth = await openClients({});
          try {
            await fifth.click(fifth.all(node => node.type === 'button' && node.props.title === 'تسجيل دفعة')[0]);
            assert.deepEqual(fifth.calls.payRow, ['sub-0001'], 'the payment window is the dashboard\'s, opened with the client');
            await fifth.click(fifth.all(node => node.type === 'button' && node.props.title === 'ملف العميل')[0]);
            assert.equal(fifth.router.navigated.at(-1).to.includes('sub-0001') || fifth.router.navigated.at(-1).to.includes('C10001'), true);
          } finally { await fifth.unmount(); }
        } finally { /* closed above */ }
      } finally { /* closed above */ }
    } finally { /* closed above */ }
  });
});

test('«تحويل» → «منتهي» saves the client with that status, closes the dialog and the page stays where it was', async t => {
  await withScreen(t, {}, async screen => {
    await screen.click(pageButton(screen, 3));
    listRequests(screen);
    await screen.click(screen.all(node => node.type === 'button' && node.props.title === 'تحويل')[0]);
    await screen.click(screen.button('✅ منتهي'));
    const confirm = screen.button('✅ تأكيد التحويل');
    await screen.click(confirm);
    const saved = screen.calls.updateSubscriber.at(-1);
    assert.equal(saved.id, 'sub-0101');
    assert.equal(saved.clientStatus, 'finished');
    assert.deepEqual(screen.calls.notify.at(-1), ['success', '✅ تم تحويل العميل إلى منتهي']);
    assert.doesNotMatch(screen.text(), /اختر نوع التحويل/);
    await screen.settle({ wait: 650 });
    assert.equal(listRequests(screen).at(-1), listAt(100), 'the refresh behind the save asks for the same page');
    assert.equal(storedPage(screen), '3');
  });
});

test('the settings gear lists the screen\'s own tools for an administrator', async t => {
  await withScreen(t, {}, async screen => {
    await screen.click(screen.all(node => node.type === 'button' && node.props.title === 'الإعدادات')[0]);
    const text = screen.text();
    for (const item of ['تابات القسم', 'توزيع غير المُسندين على التحصيل', 'التحصيل: التوزيع والشيتات', 'استيراد عملاء', 'تصدير CSV']) assert.match(text, new RegExp(item), item);
  });
});

test('«استيراد عملاء» and «التحصيل: التوزيع والشيتات» open their dialogs', async t => {
  await withScreen(t, {}, async screen => {
    await screen.click(screen.all(node => node.type === 'button' && node.props.title === 'الإعدادات')[0]);
    const before = screen.text();
    await screen.click(screen.button(/استيراد عملاء/));
    assert.notEqual(screen.text(), before);
    assert.match(screen.text(), /استيراد/);
  });
  await withScreen(t, {}, async screen => {
    await screen.click(screen.all(node => node.type === 'button' && node.props.title === 'الإعدادات')[0]);
    await screen.click(screen.button(/التحصيل: التوزيع والشيتات/));
    assert.match(screen.text(), /مسئولي التحصيل|الشيتات|التوزيع/);
  });
});

test('the export walks every page of the matching clients, 500 at a time, with the filters on', async t => {
  const table = makeClients(1200);
  await withScreen(t, { table }, async screen => {
    await screen.change(filterSelect(screen, 'has_remaining'), 'has_remaining');
    listRequests(screen);
    await screen.click(screen.all(node => node.type === 'button' && node.props.title === 'الإعدادات')[0]);
    await screen.click(screen.button(/تصدير CSV/));
    await screen.settle({ wait: 100 });
    const asked = listRequests(screen);
    assert.deepEqual(asked, [
      '/staff/subscribers?limit=500&offset=0&paged=1&remaining=has_remaining&view=active',
      '/staff/subscribers?limit=500&offset=500&paged=1&remaining=has_remaining&view=active',
      '/staff/subscribers?limit=500&offset=1000&paged=1&remaining=has_remaining&view=active',
    ]);
    assert.equal(screen.browser.downloads.length, 1);
  });
});

test('«عملاء الدقي» reads the Dokki endpoint with its own branch and its housing filters', async t => {
  await withScreen(t, { tab: 'daqqi_clients', role: 'daqqi_manager' }, async screen => {
    assert.deepEqual(listRequests(screen).slice(-1), ['/admin/dokki/clients?branch=DAQQI&limit=50&offset=0&view=active']);
    const housing = filterSelect(screen, 'housed');
    await screen.change(housing, 'housed');
    assert.deepEqual(listRequests(screen), ['/admin/dokki/clients?branch=DAQQI&housing=housed&limit=50&offset=0&view=active']);
    await screen.change(filterSelect(screen, 'housed'), 'all');
    await screen.click(screen.button(/^النشطين/));
    listRequests(screen);
    for (const [label, view] of [['المنتهين', 'finished'], ['المتوقفين', 'paused']]) {
      await screen.click(screen.button(new RegExp(`^${label}`)));
      assert.deepEqual(listRequests(screen), [`/admin/dokki/clients?branch=DAQQI&limit=50&offset=0&view=${view}`]);
    }
  });
});

test('the Dokki screen and the online screen remember their pages apart', async t => {
  const browser = makeBrowser({ answer: request => (request.method === 'GET' && /subscribers|dokki/.test(request.path) ? pagedAnswer(makeClients(140), request.query) : {}) });
  const online = await openClients({ browser });
  if (!online) return t.skip(NEEDS);
  await online.click(pageButton(online, 3));
  online.unmountKeepingStorage();
  const dokki = await openClients({ browser, tab: 'daqqi_clients', role: 'daqqi_manager' });
  try {
    assert.deepEqual(listRequests(dokki).slice(-1), ['/admin/dokki/clients?branch=DAQQI&limit=50&offset=0&view=active']);
    assert.equal(storedPage(dokki, 'online_clients'), '3');
    assert.equal(storedPage(dokki, 'daqqi_clients'), null);
  } finally { await dokki.unmount(); }
});
