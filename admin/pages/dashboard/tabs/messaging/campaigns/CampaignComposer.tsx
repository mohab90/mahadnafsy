// «حملة جديدة»: the name, the audience and its filters, the number it goes out from, the pace, the time, and the message — an approved template on the official
// API, or free text. Nothing is sent from here: the campaign is saved as a draft and reviewed in the preview.
import { Loader2, Plus } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';
import type { MessagingChannel, WhatsappCampaign } from '../../../../../lib/mysqlapi';
import { CampaignTemplatePicker } from '../CampaignTemplatePicker';
import { BRANCH_FILTER, defaultChannelId, senderOptionLabel, type CampaignDraft, type CampaignSenders } from './campaignModel';

type Props = {
  draft: CampaignDraft; setDraft: Dispatch<SetStateAction<CampaignDraft>>; connectedChannels: MessagingChannel[]; senders: CampaignSenders | null; courses: { id: string; title: string }[];
  busy: boolean; onCreate: () => void; onCancel: () => void;
};

export function CampaignComposer({ draft, setDraft, connectedChannels, senders, courses, busy, onCreate, onCancel }: Props) {
  const automatic = connectedChannels.find(channel => channel.id === defaultChannelId(draft.branchId, senders));
  return (
    <div className="bg-white border border-gray-200 rounded-2xl p-5 space-y-4">
      <h3 className="font-bold text-gray-800 text-sm">حملة جديدة</h3>
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">اسم الحملة</label>
          <input
            value={draft.name} onChange={e => setDraft(d => ({ ...d, name: e.target.value }))}
            placeholder="عرض دبلومة الصحة النفسية"
            className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm"
          />
        </div>
        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">الجمهور</label>
          <select
            value={draft.audience}
            onChange={e => setDraft(d => ({ ...d, audience: e.target.value as WhatsappCampaign['audience'] }))}
            className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm bg-white"
          >
            <option value="leads">العملاء المحتملون</option>
            <option value="subscribers">المشتركون</option>
            <option value="all">الكل</option>
          </select>
          <select value={draft.branchId} onChange={e => setDraft(d => ({ ...d, branchId: e.target.value }))} aria-label="فرع الجمهور"
            className="mt-2 w-full rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs">
            {BRANCH_FILTER.map(branch => <option key={branch.value} value={branch.value}>{branch.value ? 'فرع: ' + branch.label : branch.label}</option>)}
          </select>
          <div className="mt-2 grid grid-cols-2 gap-2">
            {draft.audience !== 'subscribers' && (
              <>
                <input value={draft.status} onChange={e => setDraft(d => ({ ...d, status: e.target.value }))}
                  placeholder="حالة الليد (اختياري)" className="rounded-lg border border-gray-300 px-2 py-1.5 text-xs" />
                <input value={draft.source} onChange={e => setDraft(d => ({ ...d, source: e.target.value }))}
                  placeholder="المصدر (اختياري)" className="rounded-lg border border-gray-300 px-2 py-1.5 text-xs" />
              </>
            )}
            {draft.audience !== 'leads' && (
              <select value={draft.courseId} onChange={e => setDraft(d => ({ ...d, courseId: e.target.value }))}
                className="col-span-2 rounded-lg border border-gray-300 bg-white px-2 py-1.5 text-xs">
                <option value="">المشتركين في أي كورس</option>
                {courses.map(course => <option key={course.id} value={course.id}>{course.title}</option>)}
              </select>
            )}
          </div>
        </div>
        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">يتبعت من</label>
          <select
            value={draft.channelId}
            onChange={e => setDraft(d => ({ ...d, channelId: e.target.value }))}
            className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm bg-white"
          >
            <option value="">{automatic ? `تلقائي — ${senderOptionLabel(automatic, senders)}` : 'تلقائي — القناة الافتراضية للشركة'}</option>
            {connectedChannels.map(c => <option key={c.id} value={c.id}>{senderOptionLabel(c, senders)}</option>)}
          </select>
          <p className="text-[11px] text-gray-500 mt-1">
            أرقام الشركة بس — مش رقم موظف. التلقائي: رقم خدمة العملاء، ولو الجمهور فرع الدقي فرقم الدقي.
          </p>
        </div>
        <div>
          <label className="block text-sm font-semibold text-gray-700 mb-1">السرعة (رسالة/دقيقة)</label>
          <input
            type="number" min={1} max={600} value={draft.throttlePerMinute}
            onChange={e => setDraft(d => ({ ...d, throttlePerMinute: Number(e.target.value) || 60 }))}
            className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm font-mono"
          />
          <p className="text-[11px] text-gray-500 mt-1">
            كل ما قلّت، كل ما كان أأمن على الرقم. 60 رقم معقول.
          </p>
        </div>
        <div className="md:col-span-2">
          <label className="block text-sm font-semibold text-gray-700 mb-1">وقت البدء (اختياري)</label>
          <input
            type="datetime-local"
            value={draft.scheduledAt}
            onChange={e => setDraft(d => ({ ...d, scheduledAt: e.target.value }))}
            className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm"
          />
          <p className="text-[11px] text-gray-500 mt-1">
            سيبها فاضية عشان تبدأ فوراً بعد المعاينة. لو حددت وقت، الرسايل هتستنى لحد الوقت ده.
          </p>
        </div>
      </div>

      <div className="flex gap-2">
        {(['template', 'text'] as const).map(mode => (
          <button key={mode} type="button" onClick={() => setDraft(d => ({ ...d, mode }))}
            className={`rounded-xl border px-3 py-1.5 text-xs font-bold ${draft.mode === mode ? 'border-emerald-400 bg-emerald-50 text-emerald-700' : 'border-gray-200 text-gray-500'}`}>
            {mode === 'template' ? 'قالب متوافق عليه (رقم الشركة الرسمي)' : 'نص حر (أرقام غير رسمية)'}
          </button>
        ))}
      </div>

      {draft.mode === 'template' ? (
        <CampaignTemplatePicker value={draft.template} onChange={template => setDraft(d => ({ ...d, template }))} />
      ) : (
      <div>
        <label className="block text-sm font-semibold text-gray-700 mb-1">نص الرسالة</label>
        <textarea
          value={draft.messageTemplate}
          onChange={e => setDraft(d => ({ ...d, messageTemplate: e.target.value }))}
          rows={4}
          placeholder={'أهلاً {{name}} 👋\nعندنا عرض جديد على دبلومة الصحة النفسية...'}
          className="w-full border border-gray-300 rounded-xl px-3 py-2 text-sm leading-relaxed"
        />
        <p className="text-[11px] text-gray-500 mt-1">
          متغيرات متاحة: <code className="bg-gray-100 px-1 rounded">{'{{name}}'}</code>{' '}
          <code className="bg-gray-100 px-1 rounded">{'{{clientCode}}'}</code>{' '}
          <code className="bg-gray-100 px-1 rounded">{'{{status}}'}</code>
        </p>
      </div>
      )}

      <div className="flex justify-end gap-2">
        <button onClick={onCancel}
          className="px-4 py-2 border border-gray-200 text-gray-600 rounded-xl text-sm font-bold hover:bg-gray-50 transition">
          إلغاء
        </button>
        <button onClick={onCreate} disabled={busy}
          className="flex items-center gap-2 px-5 py-2 bg-emerald-600 text-white rounded-xl text-sm font-bold hover:bg-emerald-700 transition disabled:opacity-50">
          {busy ? <Loader2 size={14} className="animate-spin" /> : <Plus size={14} />}إنشاء
        </button>
      </div>
    </div>
  );
}
