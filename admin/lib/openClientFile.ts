/**
 * Opens a client's file from a screen that has no router in reach (a panel that is also rendered on its own in a test): the address changes and the router, which listens to the
 * browser's history, follows. `tab=edit` opens the file on «تعديل». The same address a link to the file would have (/client/<code or id>).
 */
export function openClientFile(codeOrId: string, tab?: 'edit' | 'payments'): void {
  if (!codeOrId || typeof window === 'undefined') return;
  const address = `/client/${encodeURIComponent(codeOrId)}${tab ? `?tab=${tab}` : ''}`;
  window.history.pushState({}, '', address);
  window.dispatchEvent(new PopStateEvent('popstate'));
}
