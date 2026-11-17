import React from 'react';
import { PAYMENT_METHOD_CODES, paymentMethodLabel } from '../../../../../shared/paymentMethods';
import type { GatewayConfig } from './systemSettingsApi';

/** The rails the manual-payment integration understands, and their wording,
 *  from the one module the customer's screens read too. */
const CUSTOMER_CHANNELS = PAYMENT_METHOD_CODES;

/**
 * What a customer may pick when paying manually on the site.
 *
 * A fixed set of codes, not free text: the integration branches on them. That is
 * why this cannot merge into the cash-box list above it, and why both belong on
 * one screen rather than one value — an admin looking for وسائل الدفع should not
 * have to know which of the two they meant before they can find it.
 */
const CustomerPaymentChannels: React.FC<{
  gateway?: GatewayConfig;
  onChange: (next: GatewayConfig) => void;
}> = ({ gateway, onChange }) => {
  const selected = gateway?.manual?.supported_methods || [];
  const toggle = (channel: string) => {
    const next = selected.includes(channel)
      ? selected.filter(item => item !== channel)
      : [...selected, channel];
    onChange({ ...(gateway || {}), manual: { ...(gateway?.manual || {}), supported_methods: next } });
  };
  return (
    <section className="mt-6 rounded-2xl border border-gray-200 p-4">
      <h3 className="text-sm font-bold text-gray-900">طرق الدفع اليدوي المتاحة للعميل</h3>
      <p className="mt-0.5 mb-3 text-xs text-gray-500">
        ما يظهر للعميل عند الدفع اليدوي من الموقع. القائمة أعلاه هي خزائن المعهد التي يختار منها الموظف عند تسجيل دفعة.
      </p>
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        {CUSTOMER_CHANNELS.map(channel => (
          <label key={channel} className="flex items-center gap-2 rounded-xl border border-gray-200 p-3 text-sm">
            <input type="checkbox" checked={selected.includes(channel)} onChange={() => toggle(channel)} />
            {paymentMethodLabel(channel) || channel}
          </label>
        ))}
      </div>
    </section>
  );
};

export default CustomerPaymentChannels;
