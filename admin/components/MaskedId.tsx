import { useState } from 'react';

// A national ID or passport number in a list (18 Dec 2026 live test: the certificates list showed every client's full national ID to every employee who opens it).
// A list shows its last four; the whole number is shown on a press, to those who may see it (the certificate managers), and stays in the certificate's own detail.

/** The last four characters, the rest dotted out. */
export const idTail = (value: string | null | undefined): string => {
  const text = String(value || '').trim();
  if (!text) return '';
  return text.length > 4 ? `••••${text.slice(-4)}` : text;
};

export function MaskedId({ value, canReveal = false, className = '' }: { value: string | null | undefined; canReveal?: boolean; className?: string }) {
  const [shown, setShown] = useState(false);
  if (!value) return null;
  return (
    <span className={`font-mono ${className}`} dir="ltr">
      {shown ? value : idTail(value)}
      {canReveal && String(value).length > 4 && (
        <button type="button" onClick={() => setShown(open => !open)} className="ml-1 text-[10px] font-bold text-blue-600 hover:underline" dir="rtl">
          {shown ? 'إخفاء' : 'إظهار'}
        </button>
      )}
    </span>
  );
}
