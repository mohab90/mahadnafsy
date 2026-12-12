// «قناة جديدة»: the kind and provider, the name and number, the provider's credentials, the daily limit and whether it is the default. Credentials are sealed
// on the server and never come back; what is checked here is only that none is empty (channelModel.ts newChannelRequest).
import { Loader2, Plus } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';
import type { WapilotInstance } from '../../../../../lib/mysqlapi';
import { toDialable } from '../../../../../../shared/links/whatsappLink';
import { CAIRO_TIME_ZONE } from '../../../../../../shared/cairoDate';
import type { ChannelDraft } from './channelModel';

type Props = {
  draft: ChannelDraft; setDraft: Dispatch<SetStateAction<ChannelDraft>>; wapilotInstances: WapilotInstance[]; busyId: string;
  onFetchInstances: () => void; onAdd: () => void; onCancel: () => void;
};

export function AddChannelForm({ draft, setDraft, wapilotInstances, busyId, onFetchInstances, onAdd, onCancel }: Props) {
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-5 space-y-4">
      <h3 className="font-bold text-gray-800 text-sm">قناة جديدة</h3>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">النوع</label>
          <select
            value={draft.kind}
            onChange={e => setDraft(d => ({ ...d, kind: e.target.value as 'whatsapp' | 'messenger' }))}
            className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm bg-white"
          >
            <option value="whatsapp">واتساب</option>
            <option value="messenger">ماسنجر وانستجرام (صفحة فيسبوك)</option>
          </select>
        </div>
        {draft.kind === 'whatsapp' && (
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-1">المزوّد</label>
            <select
              value={draft.provider}
              onChange={e => setDraft(d => ({ ...d, provider: e.target.value }))}
              className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm bg-white"
            >
              <option value="green-api">Green-API</option>
              <option value="wapilot">Wapilot</option>
              <option value="meta">WhatsApp Cloud API (رقم الشركة الرسمي — صندوق الرسائل)</option>
            </select>
          </div>
        )}
        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">الاسم</label>
          <input
            value={draft.label} onChange={e => setDraft(d => ({ ...d, label: e.target.value }))}
            placeholder="واتساب الشركة الرئيسي"
            className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm"
          />
        </div>
        {draft.kind === 'whatsapp' && (
          <div>
            <label className="block text-sm font-semibold text-gray-700 mb-1">الرقم</label>
            <input
              value={draft.displayNumber} onChange={e => setDraft(d => ({ ...d, displayNumber: e.target.value }))}
              placeholder="01012345678"
              className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm font-mono"
            />
            {draft.displayNumber && !toDialable(draft.displayNumber) && (
              <p className="text-xs text-red-600 mt-1">الرقم ده مش هينفع يستقبل رسايل</p>
            )}
          </div>
        )}

        {draft.kind === 'messenger' ? (
          <>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1">Page ID</label>
              <input value={draft.pageId} onChange={e => setDraft(d => ({ ...d, pageId: e.target.value }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1">Page Access Token</label>
              <input type="password" value={draft.pageAccessToken} onChange={e => setDraft(d => ({ ...d, pageAccessToken: e.target.value }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm font-mono" />
            </div>
          </>
        ) : draft.provider === 'meta' ? (
          <>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1">Phone Number ID</label>
              <input value={draft.metaPhoneId} onChange={e => setDraft(d => ({ ...d, metaPhoneId: e.target.value }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm font-mono" />
              <p className="mt-1 text-[11px] text-gray-400">من WhatsApp Manager ← API Setup. لو دخلت رقم حساب الأعمال (WABA) بالغلط، السيستم بيصلحه لوحده لو فيه رقم واحد.</p>
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1">Access Token</label>
              <input type="password" value={draft.metaToken} onChange={e => setDraft(d => ({ ...d, metaToken: e.target.value }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm font-mono" />
            </div>
            <div className="md:col-span-2">
              <label className="block text-sm font-semibold text-gray-700 mb-1">WhatsApp Business Account ID (للقوالب)</label>
              <input value={draft.metaWabaId} onChange={e => setDraft(d => ({ ...d, metaWabaId: e.target.value }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm font-mono" />
            </div>
          </>
        ) : draft.provider === 'wapilot' ? (
          <>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1">API Key</label>
              <input type="password" value={draft.wapilotKey}
                onChange={e => setDraft(d => ({ ...d, wapilotKey: e.target.value }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1">النسخة (Instance)</label>
              <div className="flex gap-2">
                <select
                  value={draft.wapilotInstance}
                  onChange={e => setDraft(d => ({ ...d, wapilotInstance: e.target.value }))}
                  className="flex-1 border border-gray-300 rounded-xl px-3 py-2 text-sm bg-white"
                >
                  <option value="">— اختر —</option>
                  {wapilotInstances.map(i => (
                    <option key={i.uniqueName} value={i.uniqueName}>
                      {i.name} · {i.number || i.uniqueName} · {i.status}
                    </option>
                  ))}
                </select>
                {/* The unique name is a string like "instance5000" — easy to
                    mistype into a channel that verifies as broken for no
                    visible reason. Fetching the list removes the guess. */}
                <button
                  onClick={onFetchInstances}
                  disabled={!draft.wapilotKey.trim() || busyId === 'wapilot'}
                  className="px-3 py-2 bg-teal-50 text-teal-700 rounded-xl text-xs font-bold hover:bg-teal-100 transition disabled:opacity-40 whitespace-nowrap"
                >
                  {busyId === 'wapilot' ? <Loader2 size={12} className="animate-spin" /> : 'اجلب النسخ'}
                </button>
              </div>
              {wapilotInstances.map(i => i.subscriptionEndsAt && (
                <p key={i.uniqueName} className="text-[11px] text-amber-700 mt-1">
                  اشتراك «{i.name}» ينتهي {new Date(i.subscriptionEndsAt).toLocaleDateString('ar-EG-u-nu-latn', { timeZone: CAIRO_TIME_ZONE })}
                </p>
              ))}
            </div>
          </>
        ) : (
          <>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1">Instance ID</label>
              <input value={draft.instanceId} onChange={e => setDraft(d => ({ ...d, instanceId: e.target.value }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm font-mono" />
            </div>
            <div>
              <label className="block text-sm font-semibold text-gray-700 mb-1">API Token</label>
              <input type="password" value={draft.apiToken} onChange={e => setDraft(d => ({ ...d, apiToken: e.target.value }))}
                className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm font-mono" />
            </div>
          </>
        )}

        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">الحد اليومي للرسائل</label>
          <input
            type="number" min={1} value={draft.dailySendLimit}
            onChange={e => setDraft(d => ({ ...d, dailySendLimit: Number(e.target.value) || 1000 }))}
            className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm font-mono"
          />
          <p className="text-[11px] text-gray-500 mt-1">بيحمي الرقم من الإيقاف لو حصل إرسال كتير بالغلط</p>
        </div>
      </div>

      <label className="flex items-center gap-2 text-sm text-gray-600">
        <input type="checkbox" checked={draft.makeDefault}
          onChange={e => setDraft(d => ({ ...d, makeDefault: e.target.checked }))}
          className="w-4 h-4 accent-emerald-600" />
        اجعلها القناة الافتراضية للشركة
      </label>

      <div className="flex justify-end gap-2">
        <button onClick={onCancel}
          className="px-4 py-2 border border-gray-200 text-gray-600 rounded-xl text-sm font-bold hover:bg-gray-50 transition">
          إلغاء
        </button>
        <button onClick={onAdd} disabled={busyId === 'new'}
          className="flex items-center gap-2 px-5 py-2 bg-emerald-600 text-white rounded-xl text-sm font-bold hover:bg-emerald-700 transition disabled:opacity-50">
          {busyId === 'new' ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}إضافة
        </button>
      </div>
    </div>
  );
}
