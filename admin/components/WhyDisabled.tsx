/**
 * The line under a button that is off, saying what is missing (16 Nov 2026 report, suggestion 9: «أي زرار مطفي يقول ليه» — a button that is grey without a word stops a
 * new employee). Renders nothing when there is no reason. The button itself carries the same words as its title.
 */
export function WhyDisabled({ reason, className = '' }: { reason?: string | false | null; className?: string }) {
  if (!reason) return null;
  return <p role="status" className={`rounded-lg bg-red-50 px-3 py-1.5 text-xs font-bold text-red-600 ${className}`}>⛔ {reason}</p>;
}
