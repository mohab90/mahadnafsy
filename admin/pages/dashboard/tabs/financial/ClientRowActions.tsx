import { Pencil, Trash2 } from 'lucide-react';
import { openClientFile } from '../../../../lib/openClientFile';
import { askAndRemoveClient } from '../../../../lib/removeClient';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/** The client's name as a link that opens the client's file (9 Dec 2026, the owner: «لما اضغط على اسم عميل يفتح صفحة»). */
export function ClientNameLink({ id, code, name }: { id: string; code?: string | null; name: string }) {
  return (
    <button type="button" onClick={() => openClientFile(code || id)} data-testid="client-name-link" className="text-right font-bold text-gray-900 hover:text-primary-700 hover:underline">
      {name}
    </button>
  );
}

/** «تعديل» (the file opened on its edit tab) and «حذف» (asks the whole client or only the payments). */
export function ClientRowActions({ id, code, name, notify, onRemoved }: { id: string; code?: string | null; name: string; notify: NotifyFn; onRemoved?: () => void }) {
  const remove = async () => {
    const answer = await askAndRemoveClient({ id, name });
    if (!answer) return;
    notify(answer.ok ? 'success' : 'error', answer.message);
    if (answer.ok) onRemoved?.();
  };
  return (
    <span className="inline-flex items-center gap-1">
      <button type="button" onClick={() => openClientFile(code || id, 'edit')} data-testid="client-edit" title="تعديل العميل"
        className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2 py-1 text-xs font-bold text-gray-600 hover:bg-gray-50"><Pencil size={12} /> تعديل</button>
      <button type="button" onClick={() => { void remove(); }} data-testid="client-delete" title="حذف"
        className="inline-flex items-center gap-1 rounded-lg border border-red-200 bg-red-50 px-2 py-1 text-xs font-bold text-red-700 hover:bg-red-100"><Trash2 size={12} /> حذف</button>
    </span>
  );
}
