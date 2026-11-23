// One automatic message: its name, what triggers it, whom it is for, the number it goes from, and its templates — each with a live preview filled with sample
// data. Closed it is a line (the name, the trigger, the number, on or off); opened it is the editor. Nothing is saved here: the panel saves the whole list.
import { ChevronDown, ChevronUp, Copy, Plus, Trash2 } from 'lucide-react';
import {
  AUDIENCE_LABEL, MAX_TEMPLATES, PAYMENT_MESSAGE_ID, SENDER_LABEL, newId, placeholdersOf, preview, unknownPlaceholders,
  type AutoMessage, type Audience, type Catalog, type SenderChoice, type Template,
} from './autoMessagesModel';

type Props = {
  message: AutoMessage; catalog: Catalog; samples: Record<string, string | number>; open: boolean; canEdit: boolean;
  numberName: (sender: SenderChoice) => string;
  onToggleOpen: () => void; onChange: (next: AutoMessage) => void; onDuplicate: () => void; onRemove: () => void;
};

const field = 'w-full rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-sm disabled:bg-gray-50';

export function AutoMessageCard({ message, catalog, samples, open, canEdit, numberName, onToggleOpen, onChange, onDuplicate, onRemove }: Props) {
  const info = catalog[message.trigger];
  const builtin = message.id === PAYMENT_MESSAGE_ID;
  const setTemplate = (id: string, text: string) => onChange({ ...message, templates: message.templates.map(template => (template.id === id ? { ...template, text } : template)) });
  const addTemplate = (variant: string) => {
    const base = info.variants.find(item => item.key === variant) || info.variants[0];
    onChange({ ...message, templates: [...message.templates, { id: newId(), variant: base.key, text: base.text }] });
  };
  const removeTemplate = (id: string) => onChange({ ...message, templates: message.templates.filter(template => template.id !== id) });

  const templateBox = (template: Template, canDelete: boolean) => {
    const allowed = placeholdersOf(catalog, message.trigger, template.variant);
    const unknown = unknownPlaceholders(template.text, allowed);
    return (
      <div key={template.id} className="space-y-1.5 rounded-xl border border-gray-100 bg-gray-50 p-2.5">
        <textarea disabled={!canEdit} rows={4} value={template.text} onChange={event => setTemplate(template.id, event.target.value)} className={`${field} leading-relaxed`} aria-label="نص القالب" />
        <div className="flex flex-wrap items-center gap-1.5">
          {canEdit && allowed.map(key => (
            <button key={key} type="button" onClick={() => setTemplate(template.id, `${template.text}{${key}}`)}
              className="rounded-full border border-emerald-200 bg-white px-2 py-0.5 text-[11px] font-bold text-emerald-700 hover:bg-emerald-50">{`{${key}}`}</button>
          ))}
          {canEdit && canDelete && (
            <button type="button" onClick={() => removeTemplate(template.id)} className="mr-auto inline-flex items-center gap-1 text-[11px] font-bold text-rose-600 hover:underline"><Trash2 size={11} /> امسح القالب</button>
          )}
        </div>
        {unknown.length > 0 && <p className="text-[11px] font-bold text-rose-600">{`{${unknown[0]}}`} مش متاح هنا — هيوصل للعميل زي ما هو مكتوب.</p>}
        <div className="rounded-xl bg-emerald-100/70 p-2.5 text-xs leading-relaxed text-gray-800 whitespace-pre-wrap" aria-label="معاينة">{preview(template.text, samples) || '—'}</div>
      </div>
    );
  };

  return (
    <div className={`rounded-2xl border bg-white ${message.enabled ? 'border-emerald-200' : 'border-gray-200'}`}>
      <div className="flex flex-wrap items-center gap-2 p-3">
        <button type="button" onClick={onToggleOpen} aria-expanded={open} className="flex min-w-0 flex-1 items-center gap-2 text-right">
          {open ? <ChevronUp size={16} className="shrink-0 text-gray-400" /> : <ChevronDown size={16} className="shrink-0 text-gray-400" />}
          <span className="min-w-0">
            <span className="block truncate text-sm font-bold text-gray-800">{message.name}</span>
            <span className="block truncate text-[11px] text-gray-500">{info.label} · {AUDIENCE_LABEL[message.audience]} · من {numberName(message.sender)} · {message.templates.length} قالب</span>
          </span>
        </button>
        <label className="inline-flex items-center gap-1.5 text-xs font-bold text-gray-700">
          <input type="checkbox" disabled={!canEdit} checked={message.enabled} onChange={event => onChange({ ...message, enabled: event.target.checked })} />
          {message.enabled ? 'شغالة' : 'متوقفة'}
        </label>
      </div>

      {open && (
        <div className="space-y-3 border-t border-gray-100 p-3">
          <p className="text-xs text-gray-500">{info.hint}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block sm:col-span-2">
              <span className="mb-1 block text-xs font-bold text-gray-700">اسم الرسالة</span>
              <input disabled={!canEdit} value={message.name} maxLength={80} onChange={event => onChange({ ...message, name: event.target.value })} className={field} />
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-bold text-gray-700">بتتبعت لـ</span>
              <select disabled={!canEdit} value={message.audience} onChange={event => onChange({ ...message, audience: event.target.value as Audience })} className={field}>
                {(Object.keys(AUDIENCE_LABEL) as Audience[]).map(key => <option key={key} value={key}>{AUDIENCE_LABEL[key]}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-xs font-bold text-gray-700">بتتبعت من</span>
              <select disabled={!canEdit} value={message.sender} onChange={event => onChange({ ...message, sender: event.target.value as SenderChoice })} className={field}>
                {(Object.keys(SENDER_LABEL) as SenderChoice[]).map(key => <option key={key} value={key}>{SENDER_LABEL[key]}</option>)}
              </select>
            </label>
          </div>

          {info.variants.map(variant => {
            const own = message.templates.filter(template => template.variant === variant.key);
            return (
              <div key={variant.key} className="space-y-2">
                {info.variants.length > 1 && <p className="text-xs font-bold text-gray-700">{variant.label}</p>}
                {own.length === 0 && <p className="text-[11px] text-amber-700">مفيش قالب هنا — هيتبعت النص الأساسي.</p>}
                {own.map(template => templateBox(template, own.length > 1))}
                {canEdit && own.length < MAX_TEMPLATES && (
                  <button type="button" onClick={() => addTemplate(variant.key)} className="inline-flex items-center gap-1 rounded-lg border border-dashed border-emerald-300 px-2.5 py-1 text-xs font-bold text-emerald-700 hover:bg-emerald-50"><Plus size={12} /> قالب تاني</button>
                )}
              </div>
            );
          })}
          {message.templates.filter(template => template.variant === info.variants[0].key).length > 1 && (
            <p className="text-[11px] text-gray-500">أكتر من قالب: بنوزعهم بالتناوب على العملاء — كل عميل بيوصله قالب ثابت، ولو الرسالة اتبعتت له تاني بيوصله نفس القالب.</p>
          )}

          {canEdit && (
            <div className="flex flex-wrap gap-2 border-t border-gray-100 pt-2">
              <button type="button" onClick={onDuplicate} className="inline-flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1 text-xs font-bold text-gray-600 hover:bg-gray-50"><Copy size={12} /> نسخة</button>
              {!builtin && <button type="button" onClick={onRemove} className="inline-flex items-center gap-1 rounded-lg border border-rose-200 px-2.5 py-1 text-xs font-bold text-rose-600 hover:bg-rose-50"><Trash2 size={12} /> مسح الرسالة</button>}
              {builtin && <span className="text-[11px] text-gray-400">رسالة تأكيد الدفع أساسية — بتتوقف لكن مش بتتمسح.</span>}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
