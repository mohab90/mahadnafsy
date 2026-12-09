// «الخزائن»'s actions for whoever manages the books: correct a box to the amount counted, reset it, delete it, correct the overall balance, reset every box
// of a currency. Each asks first, writes to the history with the balance before and after (lib/boxBalances.js), and reloads the report.
import { useState } from 'react';
import { mysqlAdmin } from '../../../../../lib/mysqlapi';
import { confirmDialog } from '../../../../../../shared/ui/confirmDialog';
import { promptDialog } from '../../../../../../shared/ui/promptDialog';
import { num, parseAmount, unit, type Balances, type Box } from './boxesModel';

export function useBoxActions({ balances, load, setError, setInfo }: {
  balances: Balances | null; load: () => void; setError: (message: string) => void; setInfo: (message: string) => void;
}) {
  const [busy, setBusy] = useState('');
  const send = async (key: string, path: string, body: Record<string, unknown>) => {
    setBusy(key);
    try { await mysqlAdmin.adminPost(`/admin/finance/boxes/${path}`, body); setError(''); load(); }
    catch (err) { setError(err instanceof Error ? err.message : 'تعذر الحفظ'); } finally { setBusy(''); }
  };

  const askAmount = async (title: string, message: string, current: number) => {
    const answer = await promptDialog({ title, message, defaultValue: String(current), confirmLabel: 'متابعة' });
    if (answer === null) return null;
    const value = parseAmount(String(answer));
    if (!Number.isFinite(value)) { setError('اكتب رقم صحيح'); return null; }
    return value;
  };
  const askNote = async () => {
    const note = await promptDialog({ title: 'السبب', message: 'اكتب سبب التعديل (يتسجل في السجل)', placeholder: 'مثلاً: جرد آخر اليوم', confirmLabel: 'حفظ' });
    return note === null ? null : note.trim();
  };

  const editBox = async (box: Box) => {
    const amount = await askAmount('تعديل رصيد الخزنة', `${box.method} — اكتب الرصيد الصح اللي في الخزنة دلوقتي`, box.balance ?? 0);
    if (amount === null) return;
    const note = await askNote();
    if (note === null) return;
    await send(`e:${box.method}:${box.currency}`, 'balance', { method: box.method, currency: box.currency, amount, note });
  };
  const resetBox = async (box: Box) => {
    if (!await confirmDialog(`تصفير خزنة «${box.method}»؟ الرصيد (${num(box.balance ?? 0)} ${unit(box.currency)}) هيرجع صفر ويبدأ العد من دلوقتي، وهيتسجل قيد في الدفاتر بالمبلغ ده (من «نقدية وبنوك» على «فروق تصفير الخزن»). الدفعات نفسها مش بتتمسح.`)) return;
    const note = await askNote();
    if (note === null) return;
    await send(`r:${box.method}:${box.currency}`, 'reset', { method: box.method, currency: box.currency, note });
  };
  const removeBox = async (box: Box) => {
    if (!await confirmDialog(`حذف خزنة «${box.method}»؟ لو معندهاش أي حركة هتتمسح من القايمة، ولو ليها حركة هتتخبّي بس وسجلها كله يفضل موجود (مفيش حاجة بتتمسح). الخزنة لازم يكون رصيدها صفر.`)) return;
    setBusy(`d:${box.method}:${box.currency}`);
    try {
      const answer = await mysqlAdmin.adminPost<{ result: 'deleted' | 'archived' }>('/admin/finance/boxes/remove', { method: box.method, currency: box.currency });
      setError('');
      setInfo(answer.result === 'deleted' ? `اتحذفت خزنة «${box.method}» (مكانش ليها حركة).` : `خزنة «${box.method}» ليها حركة، فاتخبّت بدل ما تتمسح — سجلها محفوظ.`);
      load();
    } catch (err) { setError(err instanceof Error ? err.message : 'تعذر حذف الخزنة'); } finally { setBusy(''); }
  };
  const editTotal = async (currency: string) => {
    const amount = await askAmount('تعديل الرصيد العام', `الرصيد العام بالـ${unit(currency)} — اكتب الرقم الصح. الخزائن نفسها مش هتتغير، بتتضاف تسوية عامة بالفرق.`, balances?.totals[currency] ?? 0);
    if (amount === null) return;
    const note = await askNote();
    if (note === null) return;
    await send(`t:${currency}`, 'total', { currency, amount, note });
  };
  const resetAll = async (currency: string) => {
    if (!await confirmDialog(`تصفير كل خزائن ${unit(currency)}؟ الرصيد العام (${num(balances?.totals[currency] ?? 0)}) هيرجع صفر ويبدأ العد من دلوقتي، وهيتسجل قيد واحد في الدفاتر بالمبلغ ده.`)) return;
    // The word is typed, so a stray click cannot zero every box (16 Nov 2026 full test).
    const word = await promptDialog({ title: 'تأكيد تصفير كل الخزائن', message: 'اكتب كلمة «تصفير» عشان تتأكد إنك عايز تصفّر كل الخزائن.', placeholder: 'تصفير', confirmLabel: 'متابعة' });
    if (word === null) return;
    if (word.trim() !== 'تصفير') { setError('الكلمة غلط — اتلغى التصفير.'); return; }
    const note = await askNote();
    if (note === null) return;
    await send(`a:${currency}`, 'reset-all', { currency, note, confirmWord: word.trim() });
  };
  return { busy, setBusy, send, askNote, editBox, resetBox, removeBox, editTotal, resetAll };
}
