// One messaging channel: its label, provider, number and saved identifiers, its state, how much of the day's limit is used, what receiving has seen,
// the actions (test, default, switch, edit, delete) and — when it is being edited — the edit form. A function of its props, so it keeps focus while typing.
import { AlertTriangle, CheckCircle2, Loader2, Pencil, Power, Send, Star, Trash2 } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';
import type { MessagingChannel } from '../../../../../lib/mysqlapi';
import { toDialable } from '../../../../../../shared/links/whatsappLink';
import { CAIRO_TIME_ZONE } from '../../../../../../shared/cairoDate';
import { canTest, usageTone, usedPercent, type ChannelEdit } from './channelModel';
import type { ChannelHealth } from './useMessagingChannels';

type Props = {
  channel: MessagingChannel; busy: boolean; health: ChannelHealth | null; editing: boolean; edit: ChannelEdit; setEdit: Dispatch<SetStateAction<ChannelEdit>>;
  onTest: () => void; onDefault: () => void; onToggle: () => void; onToggleEdit: () => void; onRemove: () => void; onSave: () => void;
};

export function ChannelRow({ channel, busy, health, editing, edit, setEdit, onTest, onDefault, onToggle, onToggleEdit, onRemove, onSave }: Props) {
  const limit = channel.daily_send_limit || 0;
  const usedPct = usedPercent(channel);
  return (
    <div className="border border-gray-200 rounded-xl p-4 bg-white flex flex-col gap-3">
      <div className="flex items-start justify-between gap-3 flex-wrap">
        <div className="min-w-0">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="font-bold text-gray-800 text-sm">{channel.label}</span>
            {channel.is_default === 1 && (
              <span className="text-[11px] bg-amber-100 text-amber-700 px-2 py-0.5 rounded font-bold" title="منها بتخرج أكواد الدخول والإشعارات">الافتراضية (أكواد وإشعارات)</span>
            )}
            <span className="text-[11px] bg-gray-100 text-gray-600 px-2 py-0.5 rounded font-mono">{channel.provider}</span>
            {channel.is_active === 0 && (
              <span className="text-[11px] bg-gray-200 text-gray-600 px-2 py-0.5 rounded font-bold">موقوفة</span>
            )}
          </div>
          <div className="flex items-center gap-2 mt-1 text-xs text-gray-500">
            {channel.display_number && <span className="font-mono">+{channel.display_number}</span>}
            {channel.ownerName && <span>· {channel.ownerName}</span>}
          </div>
          {channel.credentialHints && (
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-0.5 text-[11px] text-gray-500" dir="ltr">
              {channel.credentialHints.metaPhoneId && <span>Phone Number ID: <span className="font-mono">{channel.credentialHints.metaPhoneId}</span></span>}
              {channel.credentialHints.metaWabaId && <span>WABA: <span className="font-mono">{channel.credentialHints.metaWabaId}</span></span>}
              {channel.credentialHints.pageId && <span>Page ID: <span className="font-mono">{channel.credentialHints.pageId}</span></span>}
              {channel.credentialHints.instance && <span>Instance: <span className="font-mono">{channel.credentialHints.instance}</span></span>}
              {channel.credentialHints.secretTail && <span>Token: <span className="font-mono">••••{channel.credentialHints.secretTail}</span></span>}
            </div>
          )}
          {channel.last_error && <p className="text-xs text-red-600 mt-1">{channel.last_error}</p>}
          {health && (channel.provider === 'meta' || channel.provider === 'messenger') && !channel.owner_staff_id && (() => {
            const seen = health.channels[channel.id];
            return seen?.lastInboundAt ? (
              <p className="mt-1 text-xs text-emerald-700">آخر رسالة وصلت على القناة دي: {new Date(seen.lastInboundAt).toLocaleString('ar-EG-u-nu-latn', { timeZone: CAIRO_TIME_ZONE })} · {seen.inboundThisWeek} الأسبوع ده</p>
            ) : (
              <p className="mt-1 text-xs text-amber-700">لسه ولا رسالة وصلت على القناة دي — راجع «استقبال الرسائل» فوق (عنوان الـ Webhook وأسرار السيرفر) أو ابعت رسالة تجريبية للرقم.</p>
            );
          })()}
        </div>
        <div className="flex items-center gap-1.5">
          {channel.isConnected
            ? <span className="flex items-center gap-1 text-xs font-bold text-emerald-600"><CheckCircle2 size={14} />متصلة</span>
            : <span className="flex items-center gap-1 text-xs font-bold text-amber-600"><AlertTriangle size={14} />
              {channel.status === 'error' ? 'خطأ' : 'لم تُختبر'}</span>}
        </div>
      </div>

      {limit > 0 && (
        <div>
          <div className="flex justify-between text-[11px] text-gray-500 mb-1">
            <span>مرسل اليوم</span>
            <span className="font-mono">{channel.sent_today} / {limit}</span>
          </div>
          <div className="h-1.5 bg-gray-100 rounded-full overflow-hidden">
            <div
              className={`h-full rounded-full ${usedPct > 85 ? 'bg-red-500' : usedPct > 60 ? 'bg-amber-500' : 'bg-emerald-500'}`}
              style={{ width: `${usedPct}%` }}
            />
          </div>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {/* Messenger verifies by asking Facebook who the token belongs to —
            it has no recipient to send to until a customer writes in. */}
        <button
          onClick={onTest}
          // Only a test *send* needs a number. Messenger and Wapilot both
          // verify against the provider instead, so requiring one would block
          // the check that actually works for them.
          disabled={busy || !canTest(channel)}
          title={channel.provider === 'green-api' && !channel.display_number ? 'أضف رقماً للقناة أولاً' : ''}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-green-50 text-green-700 rounded-lg text-xs font-bold hover:bg-green-100 transition disabled:opacity-40"
        >
          {busy ? <Loader2 size={12} className="animate-spin" /> : <Send size={12} />}
          {channel.kind === 'messenger' || channel.provider === 'meta' ? 'تحقّق' : 'اختبار'}
        </button>
        {!channel.owner_staff_id && channel.is_default === 0 && (
          <button
            onClick={onDefault}
            disabled={busy}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-amber-50 text-amber-700 rounded-lg text-xs font-bold hover:bg-amber-100 transition disabled:opacity-40"
          >
            <Star size={12} />اجعلها الافتراضية
          </button>
        )}
        <button
          onClick={onToggle}
          disabled={busy}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-50 text-gray-600 rounded-lg text-xs font-bold hover:bg-gray-100 transition disabled:opacity-40"
        >
          <Power size={12} />{channel.is_active === 1 ? 'إيقاف' : 'تفعيل'}
        </button>
        {/* Changing the line the institute sends from used to mean deleting
            the channel and adding it again — losing the daily counter and the
            default flag with it. The API has always accepted a partial
            update; only the panel had no way to send one. */}
        <button
          onClick={onToggleEdit}
          disabled={busy}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-sky-50 text-sky-700 rounded-lg text-xs font-bold hover:bg-sky-100 transition disabled:opacity-40"
        >
          <Pencil size={12} />{editing ? 'إلغاء' : 'تعديل'}
        </button>
        <button
          onClick={onRemove}
          disabled={busy}
          className="flex items-center gap-1.5 px-3 py-1.5 bg-red-50 text-red-600 rounded-lg text-xs font-bold hover:bg-red-100 transition disabled:opacity-40"
        >
          <Trash2 size={12} />حذف
        </button>
      </div>

      {editing && (
        <div className="border-t border-gray-100 pt-3 grid sm:grid-cols-2 gap-3">
          <div>
            <label className="block text-[11px] font-bold text-gray-600 mb-1">اسم القناة</label>
            <input
              value={edit.label} onChange={e => setEdit(v => ({ ...v, label: e.target.value }))}
              placeholder={channel.label}
              className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm"
            />
          </div>
          <div>
            <label className="block text-[11px] font-bold text-gray-600 mb-1">رقم الواتساب</label>
            <input
              value={edit.displayNumber} onChange={e => setEdit(v => ({ ...v, displayNumber: e.target.value }))}
              placeholder={channel.display_number || '01xxxxxxxxx'}
              className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm font-mono"
            />
            {edit.displayNumber && !toDialable(edit.displayNumber) && (
              <p className="text-[11px] text-red-600 mt-1">الرقم ده مش صالح للإرسال</p>
            )}
          </div>
          {channel.provider === 'wapilot' && (
            <>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">اسم النسخة (instance)</label>
                <input
                  value={edit.instance} onChange={e => setEdit(v => ({ ...v, instance: e.target.value }))}
                  placeholder="instance5000"
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">مفتاح Wapilot</label>
                <input
                  type="password" value={edit.apiKey} onChange={e => setEdit(v => ({ ...v, apiKey: e.target.value }))}
                  placeholder="سيبه فاضي لو مش هتغيّره"
                  className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm font-mono"
                />
              </div>
            </>
          )}
          {channel.provider === 'meta' && (
            <>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Phone Number ID</label>
                <input value={edit.metaPhoneId} onChange={e => setEdit(v => ({ ...v, metaPhoneId: e.target.value }))}
                  dir="ltr" className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm font-mono" />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">WhatsApp Business Account ID (للقوالب)</label>
                <input value={edit.metaWabaId} onChange={e => setEdit(v => ({ ...v, metaWabaId: e.target.value }))}
                  dir="ltr" className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm font-mono" />
              </div>
              <div className="sm:col-span-2">
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Access Token</label>
                <input type="password" value={edit.metaToken} onChange={e => setEdit(v => ({ ...v, metaToken: e.target.value }))}
                  placeholder={channel.credentialHints?.secretTail ? `محفوظ (••••${channel.credentialHints.secretTail}) — سيبه فاضي لو مش هتغيّره` : 'الصق التوكن الجديد'}
                  dir="ltr" className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm font-mono" />
              </div>
            </>
          )}
          {channel.kind === 'messenger' && (
            <>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Page ID</label>
                <input value={edit.pageId} onChange={e => setEdit(v => ({ ...v, pageId: e.target.value }))}
                  dir="ltr" className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm font-mono" />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-gray-600 mb-1">Page Access Token</label>
                <input type="password" value={edit.pageAccessToken} onChange={e => setEdit(v => ({ ...v, pageAccessToken: e.target.value }))}
                  placeholder={channel.credentialHints?.secretTail ? `محفوظ (••••${channel.credentialHints.secretTail}) — سيبه فاضي لو مش هتغيّره` : 'الصق التوكن الجديد'}
                  dir="ltr" className="w-full border border-gray-200 rounded-lg px-3 py-2 text-sm font-mono" />
              </div>
            </>
          )}
          <div className="sm:col-span-2 flex items-center gap-2">
            <button
              onClick={onSave}
              disabled={busy}
              className="flex items-center gap-1.5 px-4 py-2 bg-sky-600 text-white rounded-lg text-xs font-bold hover:bg-sky-700 transition disabled:opacity-40"
            >
              {busy ? <Loader2 size={12} className="animate-spin" /> : <Pencil size={12} />}حفظ التعديلات
            </button>
            <span className="text-[11px] text-gray-500">التوكنات مخبّية ومش بتظهر تاني بعد الحفظ، وبتتفحص مع المزوّد أول ما تتحفظ.</span>
          </div>
        </div>
      )}
    </div>
  );
}
