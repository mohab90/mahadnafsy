import React from 'react';
import { X } from 'lucide-react';
import { mysqlAdmin } from '../../lib/mysqlapi';
import { confirmDialog } from '../../../shared/ui/confirmDialog';
import { DEFAULT_CERT_TYPES, certificateTypes, type CertPricingMap } from '../../lib/certificateCatalog';

// ── Cert Pricing sub-component (extracted to avoid hooks-in-IIFE rule violation) ──
// The list and its names live in lib/certificateCatalog.ts, which every screen
// that offers a certificate reads — this one edits it.

export function CertPricingTab({ certPricingMap, saveCertPricingMap, notify }: {
  certPricingMap: CertPricingMap;
  saveCertPricingMap: (map: CertPricingMap) => void;
  notify: (type: 'success' | 'error' | 'info', text: string) => void;
}) {
  const [certTypes, setCertTypes] = React.useState(() => certificateTypes(certPricingMap));
  const [localMap, setLocalMap] = React.useState<CertPricingMap>(() => {
    const m: CertPricingMap = {};
    certificateTypes(certPricingMap).forEach(t => {
      m[t.key] = certPricingMap[t.key] || { egyptianEGP: 0, residentEGP: 0, residentSAR: 0, foreignUSD: 0 };
    });
    return m;
  });

  // Add new cert type form
  const [newKey, setNewKey] = React.useState('');
  const [newLabel, setNewLabel] = React.useState('');

  React.useEffect(() => {
    const types = certificateTypes(certPricingMap);
    setCertTypes(types);
    const fresh: CertPricingMap = {};
    types.forEach(t => {
      fresh[t.key] = certPricingMap[t.key] || { egyptianEGP: 0, residentEGP: 0, residentSAR: 0, foreignUSD: 0 };
    });
    setLocalMap(fresh);
  }, [certPricingMap]);

  const setPrice = (type: string, field: keyof CertPricingMap[string], val: string) => {
    setLocalMap(prev => ({ ...prev, [type]: { ...prev[type], [field]: Number(val) || 0 } }));
  };

  const addCertType = () => {
    const k = newKey.trim().replace(/\s+/g, '_');
    const l = newLabel.trim();
    if (!k || !l) return;
    if (certTypes.some(t => t.key === k)) { notify('error', 'هذا الكود موجود بالفعل.'); return; }
    const newTypes = [...certTypes, { key: k, label: l }];
    setCertTypes(newTypes);
    setLocalMap(prev => ({ ...prev, [k]: { egyptianEGP: 0, residentEGP: 0, residentSAR: 0, foreignUSD: 0 } }));
    setNewKey('');
    setNewLabel('');
  };

  const deleteCertType = async (key: string) => {
    if (!await confirmDialog('حذف هذا النوع من الشهادات نهائياً؟')) return;
    const newTypes = certTypes.filter(t => t.key !== key);
    setCertTypes(newTypes);
    setLocalMap(prev => { const n = { ...prev }; delete n[key]; return n; });
  };

  return (
    <article className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h3 className="font-bold text-gray-900">تسعير الشهادات الإضافية</h3>
          <p className="text-xs text-gray-500 mt-0.5">حدد سعر كل شهادة لكل فئة جنسية. اتركها صفراً إذا كانت مجانية أو تُسعَّر يدوياً.</p>
        </div>
        <button
          type="button"
          onClick={() => {
            // Only save types that are in current certTypes list
            const mapToSave: CertPricingMap = {};
            certTypes.forEach(t => {
              mapToSave[t.key] = {
                ...(localMap[t.key] || { egyptianEGP: 0, residentEGP: 0, residentSAR: 0, foreignUSD: 0 }),
                // Stored with the prices so the name survives the round trip.
                label: t.label,
              };
            });
            saveCertPricingMap(mapToSave);
            notify('success', 'تم حفظ الأسعار بنجاح.');
          }}
          className="px-4 py-2 bg-primary-600 text-white text-sm font-bold rounded-xl"
        >
          حفظ الأسعار
        </button>
      </div>

      {/* Add new cert type */}
      <div className="border border-dashed border-gray-300 rounded-xl p-3 bg-gray-50">
        <p className="text-xs font-bold text-gray-600 mb-2">➕ إضافة نوع شهادة جديد</p>
        <div className="flex flex-wrap gap-2">
          <input
            value={newKey}
            onChange={e => setNewKey(e.target.value)}
            placeholder="كود الشهادة (بدون مسافات)"
            className="flex-1 min-w-[140px] border border-gray-300 rounded-lg px-3 py-2 text-sm"
            dir="ltr"
          />
          <input
            value={newLabel}
            onChange={e => setNewLabel(e.target.value)}
            placeholder="اسم الشهادة بالعربية"
            className="flex-1 min-w-[140px] border border-gray-300 rounded-lg px-3 py-2 text-sm"
          />
          <button
            type="button"
            onClick={addCertType}
            className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-sm font-bold"
          >إضافة</button>
        </div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="bg-gray-50 text-right">
              <th className="py-2 px-3 font-bold text-gray-700 border border-gray-200 text-right">نوع الشهادة</th>
              <th className="py-2 px-3 font-bold text-blue-700 border border-gray-200 text-center">🇪🇬 مصري (ج.م)</th>
              <th className="py-2 px-3 font-bold text-green-700 border border-gray-200 text-center">👤 غير مصري مقيم في مصر (ج.م)</th>
              <th className="py-2 px-3 font-bold text-amber-700 border border-gray-200 text-center">🇸🇦 مقيم في السعودية (ر.س)</th>
              <th className="py-2 px-3 font-bold text-purple-700 border border-gray-200 text-center">✈️ دولي خارج مصر والسعودية ($)</th>
              <th className="py-2 px-3 font-bold text-gray-400 border border-gray-200 text-center">حذف</th>
            </tr>
          </thead>
          <tbody>
            {certTypes.map(t => {
              const row = localMap[t.key] || { egyptianEGP: 0, residentEGP: 0, residentSAR: 0, foreignUSD: 0 };
              const isDefault = DEFAULT_CERT_TYPES.some(d => d.key === t.key);
              return (
                <tr key={t.key} className="border-b border-gray-100 hover:bg-gray-50">
                  <td className="py-2 px-3 border border-gray-200 font-medium text-gray-800">
                    {t.label}
                    {!isDefault && <span className="mr-1 text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded">مضاف</span>}
                  </td>
                  {(['egyptianEGP', 'residentEGP', 'residentSAR', 'foreignUSD'] as const).map(field => (
                    <td key={field} className="py-1 px-2 border border-gray-200">
                      <input
                        type="number"
                        min="0"
                        value={row[field] || ''}
                        onChange={e => setPrice(t.key, field, e.target.value)}
                        placeholder="0"
                        className="w-full text-center border border-gray-200 rounded-lg px-2 py-1.5 text-sm focus:outline-none focus:border-primary-400"
                      />
                    </td>
                  ))}
                  <td className="py-1 px-2 border border-gray-200 text-center">
                    <button
                      type="button"
                      onClick={() => deleteCertType(t.key)}
                      className="p-1.5 rounded hover:bg-red-100 text-red-500"
                      title="حذف"
                    >
                      <X size={14} />
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </article>
  );
}

// ── Branch Add Form sub-component (extracted to avoid hooks-in-IIFE rule violation) ──
