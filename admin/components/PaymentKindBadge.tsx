import { PAYMENT_KIND_LABEL, PAYMENT_KIND_TONE } from '../lib/paymentKinds';

/** The kind of a payment (حجز جديد، تدوير، قسط، شهادة، …) as a small label under it. */
export function PaymentKindBadge({ kind }: { kind?: string | null }) {
  if (!kind) return null;
  return (
    <span data-testid="payment-kind" className={`inline-block rounded-full px-1.5 text-[10px] font-bold leading-4 ${PAYMENT_KIND_TONE[kind] || PAYMENT_KIND_TONE.other}`}>
      {PAYMENT_KIND_LABEL[kind] || PAYMENT_KIND_LABEL.other}
    </span>
  );
}
