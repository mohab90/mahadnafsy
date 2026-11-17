/** ✓ reached WhatsApp, ✓✓ reached the phone, blue ✓✓ read. */
export default function Ticks({ status }: { status?: string | null }) {
  if (status === 'read') return <span className="text-sky-500" title="اتقرت">✓✓</span>;
  if (status === 'delivered') return <span className="text-gray-400" title="وصلت">✓✓</span>;
  return <span className="text-gray-400" title="اتبعتت">✓</span>;
}
