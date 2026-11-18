export type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

export const errorMessage = (error: unknown): string => error instanceof Error ? error.message : String(error || '');

/** The headers of a settings request: the stored admin token as a bearer when there is one, JSON content when a body is sent. */
export function adminHeaders(json = false): HeadersInit {
  const token = localStorage.getItem('mahad-token');
  return {
    ...(json ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { Authorization: `Bearer ${token}` } : {}),
  };
}

/** The rails the manual-payment integration understands, as the gateway section stores them. */
export type GatewayConfig = {
  manual?: { enabled?: boolean; require_proof_review?: boolean; supported_methods?: string[] };
  [key: string]: unknown;
};
