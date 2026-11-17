import React from 'react';
import { FX_FALLBACK } from '../../../../lib/money';
import type { ExchangeRates } from '../systemSettingsSchema';
import { Card, Field, TextInput } from '../systemSettingsUi';

const ExchangeRatesSection: React.FC<{ data: ExchangeRates; mutateField: (f: string, v: unknown) => void }> = ({ data, mutateField }) => {
  const er = data || { sar_to_egp: FX_FALLBACK.SAR, usd_to_egp: FX_FALLBACK.USD };
  return (
    <div className="space-y-4">
      <Card title="أسعار تحويل العملات إلى الجنيه المصري" hint="تُستخدم في احتساب الإيرادات وتقارير الحسابات عبر العملات المختلفة">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-6">
          <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2">
              <span className="text-2xl">🇸🇦</span>
              <div>
                <p className="font-bold text-amber-800 text-sm">الريال السعودي → ج.م</p>
                <p className="text-xs text-amber-600">1 ر.س = ? ج.م</p>
              </div>
            </div>
            <Field label="سعر الصرف">
              <TextInput value={er.sar_to_egp} onChange={v=>mutateField('sar_to_egp', parseFloat(v)||0)} type="number" suffix="ج.م"/>
            </Field>
            <p className="text-xs text-amber-600">مثال: 1000 ر.س × {er.sar_to_egp} = {(er.sar_to_egp * 1000).toLocaleString('ar-EG-u-nu-latn')} ج.م</p>
          </div>
          <div className="bg-blue-50 border border-blue-200 rounded-xl p-4 space-y-3">
            <div className="flex items-center gap-2">
              <span className="text-2xl">🇺🇸</span>
              <div>
                <p className="font-bold text-blue-800 text-sm">الدولار الأمريكي → ج.م</p>
                <p className="text-xs text-blue-600">1 $ = ? ج.م</p>
              </div>
            </div>
            <Field label="سعر الصرف">
              <TextInput value={er.usd_to_egp} onChange={v=>mutateField('usd_to_egp', parseFloat(v)||0)} type="number" suffix="ج.م"/>
            </Field>
            <p className="text-xs text-blue-600">مثال: 100 $ × {er.usd_to_egp} = {(er.usd_to_egp * 100).toLocaleString('ar-EG-u-nu-latn')} ج.م</p>
          </div>
        </div>
      </Card>
    </div>
  );
};

export default ExchangeRatesSection;
