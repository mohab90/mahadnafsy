import { useCallback } from 'react';
import { useToast } from '../../../../shared/ui/Toast';
import { useSaveFailureToasts } from './useSaveFailureToasts';

/**
 * notify must be a stable reference: it used to be recreated on every Dashboard render, and every tab's `useEffect(..., [notify])` fetch-once hook saw that as a
 * changed dependency and re-fired. Normally invisible (a successful fetch just calls setState, doesn't touch notify again), but a tab whose initial fetch fails calls
 * notify('error', ...) inside the same effect — which re-renders Dashboard, mints a new notify, and re-fires the effect. Confirmed live: OtpSettingsTab's OTP-config
 * fetch was failing, and the resulting tight loop hammered /api/admin/sys-config?section=otp_provider dozens of times a second until the rate limiter started
 * 429-ing it too — staff could not reliably open or save واتساب/OTP channel settings. toast.show is already stable (useCallback([]) in shared/ui/Toast.tsx); notify
 * only needed to stop being rebuilt on top of it.
 * 'warning' is included because the toast renders it (its own icon and colour in shared/ui/Toast.tsx) and several tab components declare their notify prop with it:
 * a handler that accepts fewer kinds than the caller may pass is not a substitute for one that accepts them all.
 */
export function useDashboardNotify() {
  const { show: toastShow } = useToast();
  const notify = useCallback(
    (type: 'success' | 'error' | 'info' | 'warning', text: string) => toastShow(text, type),
    [toastShow]
  );
  // A save the server refused is a toast, with its reason (useSaveFailureToasts.ts).
  useSaveFailureToasts(notify);
  return { notify, toastShow };
}
