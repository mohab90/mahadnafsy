// The reasons the outbox gives for a message that did not leave (api/lib/outbox.js, whatsappDelivery.js), in words a person can read. A notice or a status quoted the code as it
// came — «category_disabled», «not_configured», «delivery_failed» — on the notifications screen (16 Nov 2026 full test).
const REASONS: [RegExp, string][] = [
  [/category_disabled/g, 'النوع ده من الرسايل مقفول'],
  [/not_configured/g, 'القناة مش متظبطة'],
  [/opted_out/g, 'العميل بعت «ستوب»'],
  [/daily_limit_reached/g, 'الرقم وصل لحده اليومي'],
  [/invalid_number/g, 'رقم العميل مكتوب غلط'],
  [/templates_need_meta/g, 'القالب محتاج واتساب الرسمي (Meta)'],
  [/delivery_failed/g, 'فشل الإرسال'],
  [/wa_otp_invalid/g, 'كود واتساب غلط'],
];

/** A text with the delivery codes it quotes written as words. */
export function deliveryReasonInWords(text: string | null | undefined): string {
  return REASONS.reduce((sentence, [pattern, words]) => sentence.replace(pattern, words), String(text ?? ''));
}
