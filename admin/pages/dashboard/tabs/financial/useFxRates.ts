import { useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/**
 * The exchange rates the books convert with. A rate older than 48 hours (or from the future) is not used: the screen says «سعر الصرف مش متسجل» and converts nothing
 * rather than convert at a stale rate. The refresh button is the accountant's.
 */
export function useFxRates(content: Record<string, string>, setContentValue: (key: string, value: string) => unknown, notify: NotifyFn) {
  const [fxRefreshing, setFxRefreshing] = useState(false);
  const refreshFxRates = async () => {
    setFxRefreshing(true);
    try {
      const r = await mysqlAdmin.adminPost<{ ok: boolean; sar_to_egp: number; usd_to_egp: number }>('/admin/fx-rates/refresh', {});
      if (r && (r as { ok?: boolean }).ok) {
        setContentValue('exchange.sar_to_egp', String((r as { sar_to_egp: number }).sar_to_egp));
        setContentValue('exchange.usd_to_egp', String((r as { usd_to_egp: number }).usd_to_egp));
        notify('success', `تم تحديث أسعار الصرف: 1 ر.س = ${(r as { sar_to_egp: number }).sar_to_egp} ج.م، 1 $ = ${(r as { usd_to_egp: number }).usd_to_egp} ج.م`);
      }
    } catch { notify('error', 'فشل تحديث أسعار الصرف'); }
    finally { setFxRefreshing(false); }
  };

  const fxUpdatedAt = new Date(content['exchange.updated_at'] || '').getTime();
  const fxFresh = Number.isFinite(fxUpdatedAt)
    && fxUpdatedAt <= Date.now()
    && Date.now() - fxUpdatedAt <= 48 * 3600000;
  const sarRate = fxFresh ? Number(content['exchange.sar_to_egp']) || 0 : 0;
  const usdRate = fxFresh ? Number(content['exchange.usd_to_egp']) || 0 : 0;
  const toEGP = (amt: number, cur: string) => cur === 'EGP' ? amt : cur === 'SAR' ? amt * sarRate : amt * usdRate;

  return { fxRefreshing, refreshFxRates, fxFresh, sarRate, usdRate, toEGP };
}
