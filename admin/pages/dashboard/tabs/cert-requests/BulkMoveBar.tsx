// «اقدر اعلم اكتر من شهاده واحددهم كلهم مع بعض … لو في بيانات ناقصه لازم تكمل الاول وطلع رساله» (30 Nov 2026): the ticked rows moved together, one by one through the same
// call a single button makes — so every rule holds — and a window that names each one that could not move and why. Shared by the three desks of the certificates section.
import { useState } from 'react';
import { AlertTriangle, Loader2 } from 'lucide-react';
import { Modal } from '../../../../../shared/ui/Modal';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import type { useRowPicker } from '../SelectionExportBar';

export type BulkFailure = { name: string; reason: string };
type Move<S extends string> = { stage: S; label: string };

export function BulkMoveBar<T extends { id: string }, S extends string>({ picker, moves, nameOf, blocked, move, onDone, notify }: {
  picker: ReturnType<typeof useRowPicker<T>>;
  moves: Array<Move<S>>;
  nameOf: (row: T) => string;
  /** Why this row cannot make this move, known before asking the server; '' when it can be tried. */
  blocked?: (row: T, stage: S) => string;
  /** One row's move; throws the server's reason. */
  move: (row: T, stage: S) => Promise<unknown>;
  onDone: () => void;
  notify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [done, setDone] = useState<number | null>(null);
  const [failures, setFailures] = useState<BulkFailure[]>([]);
  const chosen = picker.chosen;
  if (!chosen.length && !failures.length) return null;
  const run = async ({ stage, label }: Move<S>) => {
    if (!await confirmDialog({ message: `نقل ${chosen.length} محدد إلى «${label}»؟`, confirmLabel: 'نقل' })) return;
    const failed: BulkFailure[] = [];
    let moved = 0;
    setDone(0);
    for (const row of chosen) {
      const reason = blocked?.(row, stage) || '';
      if (reason) failed.push({ name: nameOf(row), reason });
      else {
        try { await move(row, stage); moved += 1; }
        catch (error) { failed.push({ name: nameOf(row), reason: error instanceof Error ? error.message : 'تعذر النقل' }); }
      }
      setDone(value => (value ?? 0) + 1);
    }
    setDone(null);
    setFailures(failed);
    if (moved) notify('success', `اتنقل ${moved} إلى «${label}»`);
    picker.clear();
    onDone();
  };
  return (
    <>
      {chosen.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border border-indigo-200 bg-indigo-50/60 px-3 py-2" data-testid="bulk-move">
          <span className="text-xs font-bold text-indigo-900">نقل المحدد ({chosen.length}):</span>
          {moves.map(item => (
            <button key={item.stage} type="button" disabled={done !== null} onClick={() => void run(item)} data-testid={`bulk-${item.stage}`}
              className="rounded-lg border border-indigo-300 bg-white px-2.5 py-1 text-xs font-bold text-indigo-800 hover:bg-indigo-100 disabled:opacity-50">{item.label}</button>
          ))}
          {done !== null && <span className="flex items-center gap-1 text-xs text-indigo-700"><Loader2 size={12} className="animate-spin" /> {done} من {chosen.length}</span>}
        </div>
      )}
      {failures.length > 0 && (
        <Modal open onClose={() => setFailures([])} size="md" title={`${failures.length} ما اتنقلش`} subtitle="كمّل الناقص وبعدين انقلهم تاني" icon={<AlertTriangle size={16} className="text-amber-600" />}>
          <ul className="max-h-[60vh] space-y-1.5 overflow-y-auto text-sm" data-testid="bulk-failures">
            {failures.map((item, index) => (
              <li key={index} className="rounded-xl bg-amber-50 px-3 py-2 text-amber-900"><b>{item.name || '—'}</b><span className="block text-xs">{item.reason}</span></li>
            ))}
          </ul>
        </Modal>
      )}
    </>
  );
}
