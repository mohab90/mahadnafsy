import { Fragment } from 'react';
import { Radio, Plus, Loader2, Building2, User } from 'lucide-react';
import { AddChannelForm } from './channels/AddChannelForm';
import { ChannelRow } from './channels/ChannelRow';
import { MetaReceivingSetup } from './channels/MetaReceivingSetup';
import { useMessagingChannels } from './channels/useMessagingChannels';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/**
 * Every identity the institute can send from, in one place.
 *
 * The admin's job here is mostly triage: which channels are connected, which
 * are erroring, and how close each is to its daily limit — because a rep whose
 * personal number is at 95% is about to stop being able to message customers
 * and nobody will tell them.
 */
export function MessagingChannelsPanel({ notify }: { notify: NotifyFn }) {
  const m = useMessagingChannels(notify);
  const { health, showAdd, loading, company, staff } = m;
  const row = (channel: Parameters<typeof ChannelRow>[0]['channel']) => (
    <ChannelRow key={channel.id} channel={channel} busy={m.busyId === channel.id} health={health} editing={m.editId === channel.id} edit={m.edit} setEdit={m.setEdit}
      onTest={() => void m.test(channel)} onDefault={() => void m.makeDefault(channel)} onToggle={() => void m.toggleActive(channel)}
      onToggleEdit={() => m.toggleEdit(channel)} onRemove={() => void m.remove(channel)} onSave={() => void m.saveEdit(channel)} />
  );

  return (
    <div className="space-y-5" dir="rtl">
      <div className="bg-gradient-to-l from-teal-600 to-emerald-600 rounded-2xl p-5 text-white flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2"><Radio size={22} />قنوات المراسلة</h2>
          <p className="text-teal-50 text-sm mt-1">القنوات اللي السيستم بيبعت منها وبيستقبل عليها</p>
        </div>
        <button
          onClick={() => m.setShowAdd(v => !v)}
          className="flex items-center gap-2 px-4 py-2 bg-white/15 hover:bg-white/25 rounded-xl text-sm font-bold transition"
        >
          <Plus size={16} />إضافة قناة
        </button>
      </div>

      <div className="rounded-2xl border border-teal-100 bg-teal-50/60 p-4 text-sm text-teal-900 space-y-1.5">
        <p className="font-bold">إزاي القنوات دي بتتقسم</p>
        <p>• <b>صندوق رسائل الشركة (الكل بيرد منه):</b> واتساب Cloud API + ماسنجر + انستجرام. الرسايل بتوصل لصندوق الرسائل والفريق كله يرد عليها. <b>انستجرام</b> مش قناة لوحدها: بيشتغل من نفس صفحة الفيسبوك المربوط بيها الحساب، فبتضيفه بإضافة قناة «ماسنجر وانستجرام» بالصفحة دي.</p>
        <p>• <b>واتساب كل موظف:</b> رقمه الشخصي، بيربطه الموظف بنفسه من «واتسابي» — منفصل تمامًا عن قنوات الشركة.</p>
        <p>• <b>رقم الأكواد والإشعارات (OTP):</b> القناة اللي عليها علامة «الافتراضية» تحت. سيبها لرقم الأكواد (01200400031) ومتغيّرهاش غير لو عايز تنقل الأكواد لرقم تاني.</p>
      </div>

      {health && <MetaReceivingSetup health={health} notify={notify} onSaveSecret={m.saveAppSecret} />}

      {showAdd && (
        <AddChannelForm draft={m.draft} setDraft={m.setDraft} wapilotInstances={m.wapilotInstances} busyId={m.busyId}
          onFetchInstances={() => void m.loadWapilotInstances()} onAdd={() => void m.add()} onCancel={() => m.setShowAdd(false)} />
      )}

      {loading ? (
        <div className="bg-white border border-gray-200 rounded-2xl p-10 text-center text-gray-400">
          <Loader2 className="animate-spin mx-auto mb-2" size={22} />جاري التحميل...
        </div>
      ) : (
        <>
          <section className="space-y-3">
            <h3 className="font-bold text-gray-700 text-sm flex items-center gap-2">
              <Building2 size={16} className="text-teal-500" />قنوات الشركة
              <span className="text-xs text-gray-400 font-normal">({company.length})</span>
            </h3>
            {company.length === 0 ? (
              <p className="text-sm text-gray-400 bg-white border border-gray-100 rounded-xl p-6 text-center">
                لا توجد قنوات بعد — أضف قناة الشركة الرئيسية عشان الرسايل تبدأ تخرج منها
              </p>
            ) : company.map(c => <Fragment key={c.id}>{row(c)}</Fragment>)}
          </section>

          <section className="space-y-3">
            <h3 className="font-bold text-gray-700 text-sm flex items-center gap-2">
              <User size={16} className="text-teal-500" />واتساب الموظفين
              <span className="text-xs text-gray-400 font-normal">({staff.length})</span>
            </h3>
            {staff.length === 0 ? (
              <p className="text-sm text-gray-400 bg-white border border-gray-100 rounded-xl p-6 text-center">
                محدش من الموظفين ربط رقمه لسه — كل موظف بيربط رقمه بنفسه من صفحة حسابه
              </p>
            ) : staff.map(c => <Fragment key={c.id}>{row(c)}</Fragment>)}
          </section>
        </>
      )}
    </div>
  );
}
