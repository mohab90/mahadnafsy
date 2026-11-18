// «قوالب ميتا»: the approved template each kind of message goes out as from a Meta number; empty is the plain text, as always.
import { FileText, Loader2 } from 'lucide-react';
import type { Dispatch, SetStateAction } from 'react';
import { KINDS, type TemplateChoice } from './healthModel';

type Props = { kinds: string[]; templates: Record<string, TemplateChoice>; setTemplates: Dispatch<SetStateAction<Record<string, TemplateChoice>>>; busy: string; onSave: () => void };

export function TemplatesCard({ kinds, templates, setTemplates, busy, onSave }: Props) {
  return (
  <div className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3">
    <h3 className="flex items-center gap-2 font-extrabold text-gray-800"><FileText size={16} /> قوالب ميتا لكل نوع</h3>
    <p className="text-xs leading-5 text-gray-500">
      ميتا مش بتوصّل رسالة عادية لحد ما كلمناش من أكتر من 24 ساعة — بتوصّل قالب متوافق عليه بس.
      اكتب اسم القالب المعتمد لكل نوع، والرسالة بتتبعت جواه كمتغير واحد {'{{1}}'}. الفاضي بيتبعت نص زي ما هو، وأي رقم مش على ميتا بيبعت النص.
    </p>
    <div className="grid gap-2 md:grid-cols-2">
      {kinds.filter(kind => KINDS[kind]).map(kind => {
        const choice = templates[kind] || { name: '', language: 'ar' };
        const set = (patch: Partial<TemplateChoice>) => setTemplates(current => ({ ...current, [kind]: { ...choice, ...patch } }));
        return (
          <label key={kind} className="flex items-center gap-2 rounded-xl border border-gray-200 px-3 py-2">
            <span className="w-32 shrink-0 text-xs font-bold text-gray-700">{KINDS[kind].label}</span>
            <input value={choice.name} onChange={event => set({ name: event.target.value })} dir="ltr" placeholder="template_name"
              className="min-w-0 flex-1 rounded-lg border border-gray-200 px-2 py-1 text-xs" />
            <input value={choice.language} onChange={event => set({ language: event.target.value })} dir="ltr" aria-label="اللغة"
              className="w-12 rounded-lg border border-gray-200 px-2 py-1 text-xs" />
          </label>
        );
      })}
    </div>
    <button disabled={!!busy} onClick={() => onSave()}
      className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-emerald-700 disabled:opacity-50">
      {busy === 'templates' ? <Loader2 size={12} className="animate-spin" /> : null} احفظ القوالب
    </button>
  </div>
  );
}
