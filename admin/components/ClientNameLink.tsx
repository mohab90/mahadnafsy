import { openClientFile } from '../lib/openClientFile';

/**
 * A client's name, anywhere in the system, as a link that opens the client's file (9 Dec 2026, the owner: «لما اضغط على اسم عميل يفتح صفحة»; 10 Dec 2026: «قاعده ثابته في
 * السيسيتم لما اضغط علي اسم اي عميل تفتح صفحته دا في كل السيستم»). The click does not reach a row or card the name sits in. Without an id it is the name alone.
 */
export function ClientNameLink({ id, code, name, className = 'font-bold text-gray-900' }: { id?: string | null; code?: string | null; name: string; className?: string }) {
  const target = code || id;
  if (!target) return <span className={className}>{name}</span>;
  return (
    <button type="button" onClick={event => { event.stopPropagation(); openClientFile(target); }} data-testid="client-name-link"
      className={`${className} text-right hover:text-primary-700 hover:underline`}>
      {name}
    </button>
  );
}
