/**
 * The operation number of a transfer, a wallet or InstaPay is optional (owner, 17 Nov 2026), but it is what stops one transfer being recorded twice — so the desk is told so
 * beside the field. A number that is typed is still compared without spaces, dashes or letter case (api/lib/transactionReference.js).
 */
export const OPERATION_NUMBER_NOTE = 'مهم: اكتب رقم العملية — بيمنع تسجيل نفس التحويل مرتين';

export function OperationNumberNote({ className = '' }: { className?: string }) {
  return <p className={`text-[11px] font-bold text-amber-700 ${className}`}>⚠️ {OPERATION_NUMBER_NOTE}</p>;
}
