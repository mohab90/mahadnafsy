import { useState } from 'react';
import { copyText } from '../../../../../../shared/copyText';
import type { ChannelHealth } from './useMessagingChannels';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

// «استقبال الرسائل في الصندوق» (26 Nov 2026, «الواتساب في صندوق الرسايل مش بيستقبل اي رسايل … وكذلك ماسنجر»). A channel can read «متصلة» and
// still receive nothing: Meta posts only to the callback address set in the app, after checking the verify token, and the server can only trust
// a post signed with the app's secret. Both lived in the server's .env, which nobody here can edit; now the secret is typed in this box and the
// token is the server's own, shown to copy (api/lib/metaWebhook.js).

export function MetaReceivingSetup({ health, notify, onSaveSecret }: {
  health: ChannelHealth; notify: NotifyFn; onSaveSecret: (secret: string) => Promise<void>;
}) {
  const [secret, setSecret] = useState('');
  const [busy, setBusy] = useState(false);
  const copy = (value: string, done: string) => { void copyText(value).then(() => notify('success', done)); };
  const save = async () => { setBusy(true); try { await onSaveSecret(secret.trim()); setSecret(''); } finally { setBusy(false); } };
  const meta = health.meta;

  return (
    <div className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3 text-sm">
      <p className="font-bold text-gray-800">استقبال الرسائل في الصندوق</p>
      <p className="text-xs text-gray-500">القناة «متصلة» معناها إن التوكن سليم للإرسال. عشان الرسايل توصل للصندوق لازم ميتا تعرف تبعت لعنوان الـ Webhook، والسيستم يعرف الـ App Secret بتاع التطبيق.</p>
      {([['whatsapp', 'واتساب Cloud API'], ['messenger', 'ماسنجر وانستجرام']] as const).map(([key, label]) => {
        const item = health.webhooks[key];
        return (
          <div key={key} className="flex flex-wrap items-center gap-2 text-xs">
            <span className="w-28 shrink-0 font-bold text-gray-700">{label}</span>
            <code className="rounded bg-gray-50 px-2 py-1 font-mono" dir="ltr">{item.url}</code>
            <button type="button" onClick={() => copy(item.url, 'اتنسخ العنوان')} className="rounded-lg bg-teal-50 px-2 py-1 font-bold text-teal-700 hover:bg-teal-100">نسخ</button>
            <span className={item.appSecret ? 'text-emerald-700' : 'text-red-600'}>{item.appSecret ? '✓ App Secret' : '✗ App Secret ناقص'}</span>
          </div>
        );
      })}
      {meta && (
        <div className="space-y-3 rounded-xl border border-teal-100 bg-teal-50/50 p-3 text-xs">
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-28 shrink-0 font-bold text-gray-700">Verify Token</span>
            <code className="rounded bg-white px-2 py-1 font-mono" dir="ltr">{meta.verifyToken}</code>
            <button type="button" onClick={() => copy(meta.verifyToken, 'اتنسخ الـ Verify Token')} className="rounded-lg bg-teal-100 px-2 py-1 font-bold text-teal-800 hover:bg-teal-200">نسخ</button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span className="w-28 shrink-0 font-bold text-gray-700">App Secret</span>
            <input value={secret} onChange={event => setSecret(event.target.value)} type="password" autoComplete="off" dir="ltr" aria-label="App Secret"
              placeholder={meta.appSecretTail ? `محفوظ (…${meta.appSecretTail}) — اكتب جديد لو عايز تغيّره` : 'الصقه من Settings ← Basic في تطبيق ميتا'}
              className="min-w-[16rem] flex-1 rounded-lg border border-gray-200 bg-white px-2 py-1 font-mono" />
            <button type="button" disabled={busy || !secret.trim()} onClick={() => { void save(); }}
              className="rounded-lg bg-teal-600 px-3 py-1 font-bold text-white hover:bg-teal-700 disabled:opacity-50">حفظ</button>
            {meta.appSecretInScreen && (
              <button type="button" disabled={busy} onClick={() => { void onSaveSecret(''); }} className="font-bold text-red-600 underline disabled:opacity-50">شيله</button>
            )}
          </div>
          <ol className="list-decimal space-y-1 ps-5 text-gray-600">
            <li>في developers.facebook.com افتح التطبيق اللي الرقم والصفحة مربوطين بيه، وانسخ الـ App Secret من Settings ← Basic وحطه فوق.</li>
            <li>واتساب: WhatsApp ← Configuration ← Webhook: الـ Callback URL هو عنوان واتساب فوق، والـ Verify Token ده، وبعدين فعّل حقل <b dir="ltr">messages</b>.</li>
            <li>ماسنجر وانستجرام: Webhooks ← Page: عنوان ماسنجر فوق ونفس الـ Verify Token، وفعّل <b dir="ltr">messages</b>.</li>
            <li>التطبيق لازم يكون Live مش Development، وإلا ماسنجر مش هيبعت رسايل العملاء.</li>
          </ol>
        </div>
      )}
    </div>
  );
}
