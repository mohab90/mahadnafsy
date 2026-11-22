import { useState } from 'react';
import type { CertificateChoice } from '../../../../context/site-data-hooks/useCatalogState';

interface Props {
  kindLabel: string;
  title: string;
  issued: number;
  requested: number;
  targets: { id: string; title: string; kind: string }[];
  busy: boolean;
  onConfirm: (choice: CertificateChoice) => void;
  onCancel: () => void;
}

/** The delete of a course or track that has certificates: what do they do? */
export default function CertificateChoiceDialog({ kindLabel, title, issued, requested, targets, busy, onConfirm, onCancel }: Props) {
  const [mode, setMode] = useState<'keep' | 'move'>('keep');
  const [moveTo, setMoveTo] = useState('');
  const total = issued + requested;
  const ready = mode === 'keep' || Boolean(moveTo);
  return (
    <div className="fixed inset-0 z-[90] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={`حذف ${kindLabel} عليه شهادات`}>
      <div className="absolute inset-0 bg-black/50" onClick={busy ? undefined : onCancel} />
      <div className="relative w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl space-y-4" dir="rtl">
        <h3 className="text-lg font-bold text-gray-900">حذف {kindLabel} «{title}»</h3>
        <p className="text-sm text-gray-700">
          عليه <b>{total}</b> شهادة ({issued} صادرة و{requested} طلب). اختار هتبقى الشهادات إزاي بعد الحذف:
        </p>
        <label className={`flex gap-3 rounded-xl border p-3 cursor-pointer ${mode === 'keep' ? 'border-primary-500 bg-primary-50' : 'border-gray-200'}`}>
          <input type="radio" name="certificate-choice" checked={mode === 'keep'} onChange={() => setMode('keep')} />
          <span className="text-sm"><b>تفضل باسمه القديم</b><br /><span className="text-gray-600">الشهادات تفضل مكتوب عليها اسم {kindLabel} المحذوف، وصفحة التحقق تعرضه.</span></span>
        </label>
        <label className={`flex gap-3 rounded-xl border p-3 cursor-pointer ${mode === 'move' ? 'border-primary-500 bg-primary-50' : 'border-gray-200'}`}>
          <input type="radio" name="certificate-choice" checked={mode === 'move'} onChange={() => setMode('move')} />
          <span className="text-sm flex-1"><b>تتنقل لكورس أو مسار موجود</b><br /><span className="text-gray-600">الشهادات تتبع اللي تختاره، وتظهر باسمه.</span>
            {mode === 'move' && (
              <select value={moveTo} onChange={event => setMoveTo(event.target.value)} aria-label="الكورس أو المسار اللي تتنقل له الشهادات"
                className="mt-2 w-full rounded-lg border border-gray-300 px-3 py-2 text-sm">
                <option value="">اختار كورس أو مسار…</option>
                {targets.map(target => <option key={target.id} value={target.id}>{target.kind} — {target.title}</option>)}
              </select>
            )}
          </span>
        </label>
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onCancel} disabled={busy} className="px-4 py-2 rounded-lg bg-gray-100 text-gray-700 text-sm">إلغاء</button>
          <button type="button" disabled={busy || !ready}
            onClick={() => onConfirm(mode === 'keep' ? { certificates: 'keep' } : { certificates: 'move', moveTo })}
            className="px-4 py-2 rounded-lg bg-red-600 text-white text-sm font-bold disabled:opacity-50">
            {busy ? 'جاري الحذف…' : `احذف ${kindLabel}`}
          </button>
        </div>
      </div>
    </div>
  );
}
