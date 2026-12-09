import { promptDialog } from '../../shared/ui/promptDialog';
import { mysqlAdmin } from './mysqlapi';
import { announceCrmChanged } from './crmChanged';

export type RemoveScope = 'payments' | 'client';
const CHOICES: [RemoveScope, string][] = [
  ['payments', 'الدفعات بس — العميل يفضل'],
  ['client', 'العميل كله — الدفعات وأرشفة العميل'],
];

/**
 * «الحذف يسألني هحذف العميل كله ولا الدفعات بس» (9 Dec 2026, the owner). Asks which, asks why, and removes through POST /admin/subscribers/:id/remove — all or nothing on the server,
 * which says which payment stopped it when one cannot go. Returns what to tell the person, or null when they backed out.
 */
export async function askAndRemoveClient(client: { id: string; name?: string }): Promise<{ ok: boolean; message: string } | null> {
  const choice = await promptDialog({
    title: `حذف ${client.name || 'العميل'}`,
    message: 'هتحذف إيه؟ المسح بيرجّع كل أثر الدفعات في الخزن والدفاتر والتقارير، وبيتسجل باسمك.',
    choices: CHOICES.map(([, label]) => label),
    confirmLabel: 'كمّل',
  });
  const scope = CHOICES.find(([, label]) => label === choice)?.[0];
  if (!scope) return null;
  const reason = await promptDialog({ title: 'سبب الحذف', message: 'اكتب السبب — بيتسجل في سجل العميل.', placeholder: 'مثلًا: عميل مكرر / دفعة اتسجلت غلط', confirmLabel: scope === 'client' ? 'احذف العميل كله' : 'احذف الدفعات' });
  if (!reason || !reason.trim()) return null;
  try {
    const answer = await mysqlAdmin.adminPost<{ removedPayments: number; archived: boolean }>(`/admin/subscribers/${encodeURIComponent(client.id)}/remove`, { scope, reason: reason.trim() });
    announceCrmChanged();
    return { ok: true, message: answer.archived
      ? `اتحذف ${client.name || 'العميل'} (اتمسح ${answer.removedPayments} دفعة واتأرشف)`
      : `اتمسحت ${answer.removedPayments} دفعة من ${client.name || 'العميل'} والعميل لسه موجود` };
  } catch (error) {
    return { ok: false, message: error instanceof Error ? error.message : 'تعذّر الحذف' };
  }
}
