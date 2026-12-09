import { useEffect, useState } from 'react';
import { Target } from 'lucide-react';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import { Card, Field, Input, NotifyFn, SaveBar, SectionHeader } from './saasConnectorUi';

/**
 * «تتبّع إعلانات جوجل» (9 Dec 2026, the owner: «عاوز اضيف البيكسل بتاع جوجل سواء للشراء او للتسجيل»). The Google Ads account and the label of each conversion,
 * kept with the site's texts (tracking.google_ads_*): the site reads them at start and sends its lead, sign-up and purchase to Google Ads (client/lib/tracking.ts).
 * Nothing here is secret: Google prints the same values in the page's own tag.
 */
const KEYS = { id: 'tracking.google_ads_id', lead: 'tracking.google_ads_lead_label', signup: 'tracking.google_ads_signup_label', purchase: 'tracking.google_ads_purchase_label' } as const;
type Values = Record<keyof typeof KEYS, string>;
const EMPTY: Values = { id: '', lead: '', signup: '', purchase: '' };
const ID = /^AW-[0-9]{6,15}$/;
const LABEL = /^[A-Za-z0-9_-]{4,64}$/;

/** A conversion's «send_to» pasted whole (AW-123/abc) gives its id and label. */
function fromSendTo(value: string): { id?: string; label: string } {
  const match = value.trim().match(/^(AW-[0-9]{6,15})\/([A-Za-z0-9_-]{4,64})$/i);
  return match ? { id: match[1].toUpperCase(), label: match[2] } : { label: value.trim() };
}

export default function GoogleAdsSettingsTab({ notify }: { notify: NotifyFn }) {
  const [values, setValues] = useState<Values>(EMPTY);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    void mysqlAdmin.getContent().then(content => {
      const read = (key: string) => String((content as Record<string, unknown>)?.[key] ?? '');
      setValues({ id: read(KEYS.id), lead: read(KEYS.lead), signup: read(KEYS.signup), purchase: read(KEYS.purchase) });
    }).catch(() => notify('error', 'الإعدادات ماتحمّلتش'));
  }, [notify]);

  const set = (key: keyof Values, value: string) => {
    if (key === 'id') { setValues(prev => ({ ...prev, id: value.trim().toUpperCase() })); setDirty(true); return; }
    const parsed = fromSendTo(value);
    setValues(prev => ({ ...prev, [key]: parsed.label, ...(parsed.id && !prev.id ? { id: parsed.id } : {}) }));
    setDirty(true);
  };

  const problem = values.id && !ID.test(values.id) ? 'رقم الحساب لازم يبقى بالشكل AW-123456789'
    : (['lead', 'signup', 'purchase'] as const).some(key => values[key] && !LABEL.test(values[key])) ? 'الـLabel حروف إنجليزي وأرقام بس (زي AbC-12_xyz)'
    : (!values.id && (values.lead || values.signup || values.purchase)) ? 'اكتب رقم الحساب AW-… الأول' : '';

  const save = async () => {
    if (problem) { notify('error', problem); return; }
    setSaving(true);
    try {
      await mysqlAdmin.patchContent({ [KEYS.id]: values.id, [KEYS.lead]: values.lead, [KEYS.signup]: values.signup, [KEYS.purchase]: values.purchase });
      setDirty(false);
      notify('success', 'اتحفظ — الموقع هيبدأ يبعت لجوجل خلال دقيقة');
    } catch (error) { notify('error', error instanceof Error ? error.message : 'ماتحفظش'); }
    finally { setSaving(false); }
  };

  const ready = ID.test(values.id);
  return (
    <div className="space-y-5" dir="rtl">
      <SectionHeader title="تتبّع إعلانات جوجل (Google Ads)" subtitle="الموقع بيبعت لجوجل كل تسجيل اهتمام، وكل حساب جديد، وكل دفع ناجح، فالإعلانات تتعلم مين بيسجّل ومين بيدفع." icon={<Target size={22} />} tone="blue" />

      <div className={`rounded-2xl border p-4 text-sm ${ready ? 'border-emerald-200 bg-emerald-50 text-emerald-800' : 'border-amber-200 bg-amber-50 text-amber-900'}`}>
        <p className="font-bold">{ready ? 'وسم جوجل للإعلانات متركّب على الموقع' : 'لسه مفيش حساب Google Ads متسجّل'}</p>
        <p className="mt-1 text-xs">من Google Ads: الأهداف ← التحويلات ← تحويل جديد ← موقع إلكتروني ← «إعداد يدوي بالكود». هتلاقي في الكود سطر فيه send_to زي AW-123456789/AbC-12_xyz — الصقه كله في خانة التحويل وهيتقسم لوحده.</p>
      </div>

      <Card title="الحساب والتحويلات" hint="سيب أي تحويل فاضي لو مش عاوزه. الشراء بيتبعت بقيمته وعملته ورقم الطلب، فجوجل مش بيعدّه مرتين.">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <Field label="رقم حساب الإعلانات (Conversion ID)"><Input value={values.id} onChange={value => set('id', value)} placeholder="AW-123456789" /></Field>
          <Field label="تحويل تسجيل الاهتمام (Lead)"><Input value={values.lead} onChange={value => set('lead', value)} placeholder="AbC-12_xyz" /></Field>
          <Field label="تحويل إنشاء حساب (تسجيل)"><Input value={values.signup} onChange={value => set('signup', value)} placeholder="AbC-12_xyz" /></Field>
          <Field label="تحويل الشراء"><Input value={values.purchase} onChange={value => set('purchase', value)} placeholder="AbC-12_xyz" /></Field>
        </div>
        {problem && <p className="mt-3 text-xs font-bold text-rose-700">{problem}</p>}
      </Card>

      <SaveBar dirty={dirty} saving={saving} onSave={() => void save()} />
    </div>
  );
}
