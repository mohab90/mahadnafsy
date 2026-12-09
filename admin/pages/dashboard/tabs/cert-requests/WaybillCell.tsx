// «رقم البوليصة» of a parcel in a shipping run (9 Dec 2026): shown under the run, typed in place. Saving it tells the client once on WhatsApp when the owner has
// «الشحن» switched on in «قنوات الرسائل» (api/lib/shipmentWaybill.js).
import { useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';

export default function WaybillCell({ batchId, items, waybill, onSaved, onError }: {
  batchId: string;
  items: Array<{ kind: string; id: string }>;
  waybill: string;
  onSaved: (text: string) => void;
  onError: (text: string) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(waybill);
  const [busy, setBusy] = useState(false);
  if (!editing) {
    return (
      <button type="button" onClick={() => { setValue(waybill); setEditing(true); }} data-testid="waybill-edit"
        className={`mt-0.5 block text-[10px] font-bold ${waybill ? 'text-gray-700' : 'text-cyan-700 underline'}`} title="رقم البوليصة من شركة الشحن">
        {waybill ? `بوليصة ${waybill}` : '+ رقم البوليصة'}
      </button>
    );
  }
  const save = async () => {
    setBusy(true);
    try {
      const done = await mysqlAdmin.adminPost<{ updated: number; messaged: number }>(`/admin/shipment-batches/${encodeURIComponent(batchId)}/waybill`, { items, waybill: value.trim() });
      setEditing(false);
      onSaved(value.trim() ? `رقم البوليصة اتحفظ${done.messaged ? ' — والعميل هيوصله واتساب لو نوع «الشحن» مفتوح' : ''}` : 'رقم البوليصة اتشال');
    } catch (error) { onError(error instanceof Error ? error.message : 'رقم البوليصة ما اتحفظش'); }
    finally { setBusy(false); }
  };
  return (
    <span className="mt-0.5 flex items-center gap-1">
      <input autoFocus dir="ltr" maxLength={60} value={value} onChange={event => setValue(event.target.value)} aria-label="رقم البوليصة"
        onKeyDown={event => { if (event.key === 'Enter') void save(); if (event.key === 'Escape') setEditing(false); }}
        className="w-28 rounded border border-gray-300 px-1 py-0.5 text-[11px]" />
      <button type="button" disabled={busy} onClick={() => void save()} className="rounded bg-cyan-600 px-1.5 py-0.5 text-[10px] font-bold text-white disabled:opacity-40">احفظ</button>
      <button type="button" onClick={() => setEditing(false)} className="text-[10px] text-gray-400">إلغاء</button>
    </span>
  );
}
