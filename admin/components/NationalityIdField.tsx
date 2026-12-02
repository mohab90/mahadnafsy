// «لما بسجل بيانات الشهاده … المفروض يسال هو مصري ولا لاء عشان يظهر هو المطلوب رقم قومي ولا رقم جواز وهويه» (2 Dec 2026, the owner).
// The question comes first, and what is asked for follows it: an Egyptian's 14-digit national id, anyone else's passport or residence number.
// The answer is the client's nationality (subscribers.nationality), the one the certificate prices and the id check read.

export const NATIONALITY_CHOICES = [
  ['NON_EGYPTIAN_EGYPT', 'مقيم في مصر'],
  ['SAUDI_RESIDENT', 'مقيم في السعودية'],
  ['INTERNATIONAL', 'مقيم برّه مصر والسعودية'],
] as const;

/** The stored value as this field reads it: '' (not asked yet), 'EGYPTIAN', or one of the three above. */
export const normalNationality = (value: string | null | undefined) => String(value || '').trim().toUpperCase();

export function NationalityIdField({ nationality, onNationality, idNumber, onIdNumber, field }: {
  nationality: string;
  onNationality: (value: string) => void;
  idNumber: string;
  onIdNumber: (value: string) => void;
  field: string;
}) {
  const egyptian = nationality === 'EGYPTIAN';
  const asked = nationality !== '';
  const pill = (on: boolean) => `flex-1 rounded-xl border px-3 py-2 text-sm font-bold transition ${on ? 'border-amber-600 bg-amber-600 text-white' : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50'}`;
  return (
    <div className="space-y-2">
      <p className="text-xs font-bold text-gray-700">العميل مصري؟</p>
      <div className="flex gap-2">
        <button type="button" className={pill(egyptian)} onClick={() => onNationality('EGYPTIAN')}>مصري</button>
        <button type="button" className={pill(asked && !egyptian)} onClick={() => { if (egyptian || !asked) onNationality('NON_EGYPTIAN_EGYPT'); }}>مش مصري</button>
      </div>
      {asked && !egyptian && (
        <label className="block text-xs font-bold text-gray-700">مقيم فين؟
          <select value={nationality} onChange={event => onNationality(event.target.value)} className={`${field} mt-1`}>
            {NATIONALITY_CHOICES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </label>
      )}
      {asked && (
        <label className="block text-xs font-bold text-gray-700">{egyptian ? 'الرقم القومي (14 رقم)' : 'رقم الجواز أو الهوية / الإقامة'}
          <input value={idNumber} onChange={event => onIdNumber(event.target.value)} dir="ltr" inputMode={egyptian ? 'numeric' : 'text'}
            placeholder={egyptian ? '29801011234567' : 'A12345678'} className={`${field} mt-1 font-mono`} />
        </label>
      )}
      {!asked && <p className="text-[11px] text-amber-700">اختار الأول عشان يظهر المطلوب: رقم قومي ولا رقم جواز/هوية.</p>}
    </div>
  );
}
