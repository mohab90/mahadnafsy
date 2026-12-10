import { useEffect, useState } from 'react';
import { ArrowLeftRight, CheckCircle2, GitMerge, Loader2, Search, Undo2 } from 'lucide-react';
import { Modal } from '../../../../../shared/ui/Modal';
import { phoneShown } from '../../../../../shared/phoneDisplay';
import { cairoDay } from '../../../../../shared/cairoDate';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { ClientMergeFile, ClientMergePreview } from '../../../../lib/api/clientsApi';
import type { ClientRow } from './clientDbRules';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
type Found = { id: string; clientCode: string; name: string; phone: string; branch: string };

const money = (value: number) => `${value.toLocaleString('ar-EG-u-nu-latn')} ج`;

/** One file in the side-by-side view. */
function FileCard({ file, kept }: { file: ClientMergeFile; kept: boolean }) {
  const line = (label: string, value: string) => (
    <div className="flex gap-2 text-xs"><span className="w-20 shrink-0 text-gray-400">{label}</span><span className="min-w-0 flex-1 text-gray-700 [overflow-wrap:anywhere]">{value}</span></div>
  );
  return (
    <section className={`flex-1 rounded-xl border-2 p-3 ${kept ? 'border-emerald-300 bg-emerald-50/40' : 'border-rose-200 bg-rose-50/30'}`}>
      <p className={`mb-2 inline-block rounded-full px-2 py-0.5 text-[11px] font-bold ${kept ? 'bg-emerald-600 text-white' : 'bg-rose-100 text-rose-700'}`}>
        {kept ? 'ده اللي هيفضل' : 'ده اللي هيتدمج ويتقفل'}
      </p>
      <h4 className="mb-2 text-sm font-bold text-gray-900">{file.name || 'بدون اسم'}</h4>
      <div className="space-y-1">
        {line('الكود', file.code ? `#${file.code}` : '—')}
        {line('الأرقام', file.phones.map(phoneShown).join(' · ') || '—')}
        {line('الفرع', file.branchName)}
        {line('البيّاع', file.seller || '—')}
        {line('المدفوع', `${money(file.paid)} (${file.payments} دفعة)`)}
        {line('الكورسات', file.courses.join('، ') || '—')}
        {line('دخول الموقع', file.login ? (file.login.email || file.login.phone || 'موجود') : 'مفيش')}
      </div>
    </section>
  );
}

/**
 * «دمج» (10 Dec 2026, the owner: «محتاج يبقي زر اسمه دمج انا اعرف ادمج حساب علي حساب تاني في قاعده العملاء»): pick the other file by name, number or code,
 * see both side by side, choose which stays, confirm; then «تراجع» while the dialog is open. The merge is the server's (api/lib/clientMerge.js).
 */
export function MergeClientDialog({ row, notify, onClose, onChanged }: { row: ClientRow; notify: NotifyFn; onClose: () => void; onChanged: () => void }) {
  const [q, setQ] = useState('');
  const [found, setFound] = useState<Found[]>([]);
  const [searching, setSearching] = useState(false);
  const [other, setOther] = useState<Found | null>(null);
  const [keepId, setKeepId] = useState(row.id);
  const [preview, setPreview] = useState<ClientMergePreview | null>(null);
  const [loading, setLoading] = useState(false);
  const [confirmed, setConfirmed] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState<{ id: string; keepName: string } | null>(null);
  const [keepLogin, setKeepLogin] = useState('');

  useEffect(() => {
    const text = q.trim();
    if (text.length < 2 || other) { setFound([]); return undefined; }
    let alive = true;
    const timer = setTimeout(() => {
      setSearching(true);
      const query = new URLSearchParams({ type: 'subscriber', sort: 'date_desc', limit: '8', offset: '0', q: text });
      mysqlAdmin.adminGet<{ rows: Found[] }>(`/admin/client-db/page?${query}`)
        .then(result => { if (alive) setFound(result.rows.filter(item => item.id !== row.id)); })
        .catch(error => { if (alive) notify('error', error instanceof Error ? error.message : 'تعذّر البحث'); })
        .finally(() => { if (alive) setSearching(false); });
    }, 300);
    return () => { alive = false; clearTimeout(timer); };
  }, [q, other, row.id, notify]);

  const mergeId = other ? (keepId === row.id ? other.id : row.id) : '';
  useEffect(() => {
    if (!other) { setPreview(null); return undefined; }
    let alive = true;
    setLoading(true); setConfirmed(false);
    mysqlAdmin.previewClientMerge(keepId, mergeId)
      .then(result => { if (alive) { setPreview(result); setKeepLogin(result.logins?.suggested || ''); } })
      .catch(error => { if (alive) { setPreview(null); notify('error', error instanceof Error ? error.message : 'تعذّر عرض الملفين'); } })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, [other, keepId, mergeId, notify]);

  const hard = preview?.refusals.filter(item => !item.confirmable) || [];
  const soft = preview?.refusals.filter(item => item.confirmable) || [];
  const ready = Boolean(preview?.canMerge) && (!preview?.needsConfirm || confirmed) && (!preview?.logins || Boolean(keepLogin)) && !busy;

  const doMerge = async () => {
    if (!preview) return;
    setBusy(true);
    try {
      const result = await mysqlAdmin.mergeClients({ keepId, mergeId, reason: reason.trim() || undefined, confirmBranches: confirmed, keepLogin: preview.logins ? keepLogin : undefined });
      setDone({ id: result.id, keepName: result.keep?.name || preview.keep.name });
      notify('success', `تم دمج ${preview.merge.name || 'الملف'} في ${preview.keep.name || 'الملف'}`);
      onChanged();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذّر الدمج');
    } finally { setBusy(false); }
  };

  const doUndo = async () => {
    if (!done) return;
    setBusy(true);
    try {
      await mysqlAdmin.undoClientMerge(done.id);
      notify('success', 'تم التراجع عن الدمج — الملفين رجعوا زي ما كانوا');
      onChanged();
      onClose();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذّر التراجع');
    } finally { setBusy(false); }
  };

  return (
    <Modal open onClose={onClose} title="دمج ملفين" subtitle={`${row.name}${row.clientCode ? ` · #${row.clientCode}` : ''}`} icon={<GitMerge size={18} />} tone="indigo" size="xl" closeOnBackdrop={false}
      footer={done ? (
        <div className="flex justify-end gap-2">
          <button type="button" onClick={doUndo} disabled={busy} className="flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-4 py-2 text-sm font-bold text-amber-700 hover:bg-amber-100 disabled:opacity-50"><Undo2 size={15} /> تراجع</button>
          <button type="button" onClick={onClose} className="rounded-xl bg-emerald-600 px-5 py-2 text-sm font-bold text-white hover:bg-emerald-700">تمام</button>
        </div>
      ) : (
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl border border-gray-200 px-4 py-2 text-sm font-bold text-gray-600 hover:bg-gray-50">إلغاء</button>
          <button type="button" onClick={doMerge} disabled={!ready} className="flex items-center gap-1.5 rounded-xl bg-indigo-600 px-5 py-2 text-sm font-bold text-white hover:bg-indigo-700 disabled:opacity-40">
            {busy ? <Loader2 size={15} className="animate-spin" /> : <GitMerge size={15} />} تأكيد الدمج
          </button>
        </div>
      )}>
      <div className="space-y-4" dir="rtl">
        {done ? (
          <div className="flex flex-col items-center gap-2 py-8 text-center">
            <CheckCircle2 size={40} className="text-emerald-600" />
            <p className="text-base font-bold text-gray-900">تم الدمج في ملف {done.keepName}</p>
            <p className="text-xs text-gray-500">كل المدفوعات والكورسات بقت على الملف ده، والملف التاني اتقفل واتحفظ في الأرشيف. لو غلط دوس «تراجع».</p>
          </div>
        ) : !other ? (
          <div>
            <label className="mb-1 block text-xs font-bold text-gray-600">ادمج مع مين؟ دوّر بالاسم أو الرقم أو الكود</label>
            <div className="relative">
              <Search size={15} className="absolute right-3 top-2.5 text-gray-400" />
              <input autoFocus value={q} onChange={event => setQ(event.target.value)} placeholder="اسم / رقم / كود العميل التاني"
                className="w-full rounded-xl border border-gray-200 py-2 pl-3 pr-9 text-sm focus:border-indigo-400 focus:outline-none" />
            </div>
            <ul className="mt-2 divide-y divide-gray-100 rounded-xl border border-gray-100">
              {searching && <li className="p-3 text-center text-xs text-gray-400">بيدوّر…</li>}
              {!searching && q.trim().length >= 2 && found.length === 0 && <li className="p-3 text-center text-xs text-gray-400">مفيش عملاء بالاسم ده</li>}
              {found.map(item => (
                <li key={item.id}>
                  <button type="button" onClick={() => setOther(item)} className="flex w-full items-center justify-between gap-2 p-2.5 text-right text-sm hover:bg-indigo-50">
                    <span className="font-semibold text-gray-800">{item.name}</span>
                    <span className="flex gap-2 text-xs text-gray-400">
                      {item.clientCode && <span className="font-mono">#{item.clientCode}</span>}
                      <span dir="ltr">{phoneShown(item.phone) || '—'}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <button type="button" onClick={() => { setOther(null); setKeepId(row.id); }} className="text-xs font-bold text-indigo-600 hover:underline">← اختار عميل تاني</button>
              <button type="button" onClick={() => setKeepId(keepId === row.id ? other.id : row.id)} disabled={loading}
                className="flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-bold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50">
                <ArrowLeftRight size={13} /> بدّل: خلّي التاني هو اللي يفضل
              </button>
            </div>
            {loading || !preview ? (
              <p className="py-10 text-center text-sm text-gray-400"><Loader2 size={18} className="mx-auto mb-2 animate-spin" />بيجهز المقارنة…</p>
            ) : (
              <>
                <div className="flex flex-col gap-3 sm:flex-row">
                  <FileCard file={preview.keep} kept />
                  <FileCard file={preview.merge} kept={false} />
                </div>
                <p className="rounded-xl bg-gray-50 p-3 text-xs text-gray-600">
                  بعد الدمج: <b>{preview.keep.name}</b> هيبقى عليه <b className="text-emerald-700">{money(preview.after.paid)}</b> ({preview.after.payments} دفعة) و{preview.after.courses.length} كورس.
                  الملف اللي هيفضل بيفضل بفرعه وبيّاعه، والتاني بيتقفل ويتحفظ في الأرشيف — مفيش دفعة بتتمسح، ومفيش رسالة بتروح للعميل.
                </p>
                {preview.priorShared.length > 0 && (
                  <div className="space-y-1 rounded-xl border border-sky-200 bg-sky-50 p-3 text-xs text-sky-900">
                    <p className="font-bold">فلوس قبل السيستم على نفس الكورس في الملفين — هيفضل المبلغ الأكبر (مش هيتجمعوا):</p>
                    {preview.priorShared.map(item => (
                      <p key={item.item}>{item.title}: المبلغ القديم: {money(item.keep)} / {money(item.merge)} → هيفضل الأكبر <b>{money(item.kept)}</b></p>
                    ))}
                  </div>
                )}
                {preview.logins && (
                  <fieldset className="space-y-2 rounded-xl border border-indigo-200 bg-indigo-50/50 p-3 text-xs">
                    <legend className="px-1 font-bold text-indigo-800">حساب الدخول اللي يفضل</legend>
                    <p className="text-gray-600">الملفين ليهم دخول على الموقع، والعميل لازم يكون له حساب واحد. اللي هتختاره يفضل على الملف، والتاني هيتقفل (مش هيتمسح) ويتطلع من أي جهاز داخل بيه.</p>
                    {preview.logins.options.map(option => (
                      <label key={option.id} className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2 ${keepLogin === option.id ? 'border-indigo-400 bg-white' : 'border-transparent'}`}>
                        <input type="radio" name="keep-login" checked={keepLogin === option.id} onChange={() => setKeepLogin(option.id)} className="mt-0.5 accent-indigo-600" />
                        <span className="min-w-0 flex-1">
                          <span dir="ltr" className="font-semibold text-gray-800 [overflow-wrap:anywhere]">{option.email || phoneShown(option.phone) || '—'}</span>
                          <span className="block text-gray-500">
                            {option.signIns} مرة دخول · آخر دخول {option.lastSignIn ? cairoDay(option.lastSignIn) : 'مفيش'}
                            {option.fileId === preview.keep.id ? ' · من الملف اللي هيفضل' : ' · من الملف اللي هيتدمج'}
                            {option.id === preview.logins?.suggested && <b className="text-indigo-700"> · بيستخدمه أكتر</b>}
                          </span>
                        </span>
                      </label>
                    ))}
                  </fieldset>
                )}
                {hard.map(item => <p key={item.code} className="rounded-xl border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">{item.message}</p>)}
                {soft.map(item => (
                  <label key={item.code} className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-800">
                    <input type="checkbox" checked={confirmed} onChange={event => setConfirmed(event.target.checked)} className="mt-0.5 accent-amber-600" />
                    <span>{item.message}</span>
                  </label>
                ))}
                {preview.canMerge && (
                  <div>
                    <label className="mb-1 block text-xs font-bold text-gray-600">سبب الدمج (اختياري)</label>
                    <input value={reason} onChange={event => setReason(event.target.value)} maxLength={300} placeholder="مثلاً: نفس العميلة اتسجلت مرتين"
                      className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm focus:border-indigo-400 focus:outline-none" />
                  </div>
                )}
              </>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
