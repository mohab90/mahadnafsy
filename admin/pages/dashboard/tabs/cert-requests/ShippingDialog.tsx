// «في الشحن»: the dialog that sends one certificate to the shipping company — the client's detailed address and the governorate (both required) and the day it goes (today, editable).
import { useState } from 'react';
import { Loader2, Truck } from 'lucide-react';
import { Modal } from '../../../../../shared/ui/Modal';
import { cairoDateOnly } from '../../../../../shared/cairoDate';
import { EGYPT_GOVERNORATES } from '../../../../constants/egyptGovernorates';
/** What the dialog reads of a certificate: an additional one (CertRow) or an institute one (institute-certificates/instituteCertificateRules.ts Row). */
type Shippable = { subscriberName: string; shippingAddress?: string | null; governorate?: string | null; shippedAt?: string | null };

const field = 'w-full rounded-xl border border-gray-200 px-3 py-2 text-sm focus:border-cyan-500 focus:outline-none';

type Props = { row: Shippable; saving: boolean; onClose: () => void; onSave: (shipping: { address: string; governorate: string; date: string }) => void; /** The address kept before shipping: no date, no move. */ addressOnly?: boolean };

/** Both are on the certificate: «في الشحن» asks for nothing (29 Nov 2026). The server's own rule (api/lib/certificateShipping.js). */
export const hasAddress = (row: { shippingAddress?: string | null; governorate?: string | null }) => String(row.shippingAddress || '').trim().length >= 8 && EGYPT_GOVERNORATES.includes(String(row.governorate || ''));

export function ShippingDialog({ row, saving, onClose, onSave, addressOnly = false }: Props) {
  const [address, setAddress] = useState(row.shippingAddress || '');
  const [governorate, setGovernorate] = useState(row.governorate || '');
  const [date, setDate] = useState(row.shippedAt || cairoDateOnly());
  const ready = address.trim().length >= 8 && EGYPT_GOVERNORATES.includes(governorate) && !!date;
  return (
    <Modal open onClose={onClose} size="md" tone="indigo" closeOnBackdrop={false} icon={<Truck size={16} />} title={addressOnly ? 'العنوان والمحافظة' : 'في الشحن'} subtitle={row.subscriberName}
      footer={(
        <div className="flex items-center justify-end gap-2">
          <button type="button" onClick={onClose} className="rounded-xl px-4 py-2 text-sm font-bold text-gray-600 hover:bg-gray-100">إلغاء</button>
          <button type="button" disabled={saving || !ready} onClick={() => onSave({ address: address.trim(), governorate, date })} data-testid="ship-save"
            className="flex items-center gap-1.5 rounded-xl bg-cyan-600 px-5 py-2 text-sm font-bold text-white hover:bg-cyan-700 disabled:opacity-40">
            {saving && <Loader2 size={14} className="animate-spin" />} {addressOnly ? 'حفظ' : 'تأكيد الشحن'}
          </button>
        </div>
      )}>
      <div className="space-y-3" dir="rtl">
        <label className="block space-y-1 text-xs font-bold text-gray-600">عنوان العميل بالتفصيل *
          <textarea autoFocus rows={3} className={field} value={address} onChange={event => setAddress(event.target.value)} placeholder="الشارع، رقم العمارة، الدور، المنطقة" />
        </label>
        <label className="block space-y-1 text-xs font-bold text-gray-600">المحافظة *
          <select className={field} value={governorate} onChange={event => setGovernorate(event.target.value)}>
            <option value="">— اختار المحافظة —</option>
            {EGYPT_GOVERNORATES.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
        </label>
        {!addressOnly && <label className="block space-y-1 text-xs font-bold text-gray-600">تاريخ الإرسال لشركة الشحن
          <input type="date" className={field} value={date} max={cairoDateOnly()} onChange={event => setDate(event.target.value)} />
        </label>}
        <p className="text-[11px] text-gray-500">{addressOnly ? 'لما تضغط «في الشحن» مش هيتسأل عليهم تاني.' : 'بعد التأكيد العميل بيظهر في شيت «شركة الشحن».'}</p>
      </div>
    </Modal>
  );
}
