import { useState, useEffect, useCallback } from 'react';
import { buildContentPatch, parseContentSections, SECTIONS, type SectionData, type SectionKey } from '../systemSettingsSchema';
import { adminHeaders, errorMessage, type GatewayConfig, type NotifyFn } from './systemSettingsApi';

type EditableSectionData = Record<string, unknown>;

/**
 * Everything the settings screen holds: every section's data, which are unsaved, which are being saved, and the payment gateway that وسائل الدفع edits beside its cash boxes.
 * The sections come from two places — sys-config and the site content — and are saved back to the one they came from.
 */
export function useSystemSettings(notify: NotifyFn) {
  const [data, setData] = useState<Partial<Record<SectionKey, SectionData>>>({});
  const [dirty, setDirty] = useState<Set<SectionKey>>(new Set());
  const [saving, setSaving] = useState<Set<SectionKey>>(new Set());
  const [globalLoading, setGlobalLoading] = useState(true);
  // Owned by إعدادات الدفع, edited here because وسائل الدفع is one screen: the
  // institute's cash boxes and the channels a customer may pick.
  const [gateway, setGateway] = useState<GatewayConfig | undefined>(undefined);

  // Load both sys-config and content on mount
  useEffect(() => {
    (async () => {
      try {
        const [cfgRes, contentRes] = await Promise.all([
          fetch('/api/admin/sys-config', { credentials: 'include', headers: adminHeaders() }),
          fetch('/api/admin/content',    { credentials: 'include', headers: adminHeaders() }),
        ]);
        const cfg     = cfgRes.ok     ? await cfgRes.json()     : {};
        const rawContent = contentRes.ok ? await contentRes.json() : {};
        const contentSections = parseContentSections(rawContent);
        setData({ ...cfg, ...contentSections });
        setGateway(cfg.payment_gateway as GatewayConfig | undefined);
      } catch {
        notify('error', 'فشل تحميل الإعدادات');
      } finally {
        setGlobalLoading(false);
      }
    })();
  }, [notify]);

  const save = useCallback(async (key: SectionKey) => {
    const section = SECTIONS.find(s => s.key === key)!;
    const payload = data[key];
    if (payload === undefined) {
      notify('error', `"${section.label}" لم تُحمَّل بعد — أعد فتح الصفحة وحاول تاني`);
      return;
    }
    setSaving(s => new Set([...s, key]));
    try {
      if (section.source === 'content') {
        const patch = buildContentPatch(key, payload);
        // An empty patch is accepted by the API and changes nothing, so sending
        // it and reporting success is how a setting silently fails to save.
        if (!Object.keys(patch).length) {
          throw new Error(`لا يوجد ما يُحفظ في "${section.label}" — أبلغ الدعم بهذه الرسالة`);
        }
        const res = await fetch('/api/admin/content', {
          method: 'PATCH', credentials: 'include',
          headers: adminHeaders(true),
          body: JSON.stringify(patch),
        });
        // The server's own words (a box that still holds money is not taken off the list, 25 Nov 2026), not the raw JSON.
        if (!res.ok) { const text = await res.text(); let said = text; try { said = JSON.parse(text).error || text; } catch { /* plain text */ } throw new Error(said); }

        // وسائل الدفع covers the cash boxes (content) and the customer's
        // channels (the gateway section), so both go in one press.
        if (key === 'payment_methods' && gateway) {
          const currentRes = await fetch('/api/admin/sys-config?section=payment_gateway', {
            credentials: 'include', headers: adminHeaders(),
          });
          const current = currentRes.ok ? await currentRes.json() as GatewayConfig : gateway;
          const merged: GatewayConfig = {
            ...current,
            manual: {
              ...(current?.manual || {}),
              supported_methods: gateway.manual?.supported_methods || [],
            },
          };
          const gatewayRes = await fetch('/api/admin/sys-config/payment_gateway', {
            method: 'PUT', credentials: 'include',
            headers: adminHeaders(true),
            body: JSON.stringify(merged),
          });
          if (!gatewayRes.ok) throw new Error(await gatewayRes.text());
          setGateway(merged);
        }
      } else {
        const res = await fetch(`/api/admin/sys-config/${key}`, {
          method: 'PUT', credentials: 'include',
          headers: adminHeaders(true),
          body: JSON.stringify(payload),
        });
        if (!res.ok) throw new Error(await res.text());
      }
      setDirty(d => { const n = new Set(d); n.delete(key); return n; });
      notify('success', `✅ تم حفظ "${section.label}"`);
    } catch (e: unknown) {
      notify('error', 'خطأ في الحفظ: ' + errorMessage(e));
    } finally {
      setSaving(s => { const n = new Set(s); n.delete(key); return n; });
    }
  }, [data, gateway, notify]);

  const reset = useCallback(async (key: SectionKey) => {
    if (!confirm('هل تريد إعادة هذا القسم للقيم الافتراضية؟')) return;
    const section = SECTIONS.find(s => s.key === key)!;
    try {
      if (section.source === 'content') {
        // Reload from content API
        const res = await fetch('/api/admin/content', { credentials: 'include', headers: adminHeaders() });
        const raw = await res.json();
        const contentSections = parseContentSections(raw);
        setData(d => ({ ...d, [key]: contentSections[key as keyof typeof contentSections] }));
      } else {
        const res = await fetch(`/api/admin/sys-config/${key}/reset`, { method: 'POST', credentials: 'include', headers: adminHeaders() });
        const json = await res.json();
        setData(d => ({ ...d, [key]: json.data }));
      }
      setDirty(d => { const n = new Set(d); n.delete(key); return n; });
      notify('info', 'تمت إعادة الإعدادات');
    } catch {
      notify('error', 'فشل إعادة التعيين');
    }
  }, [notify]);

  const mutate = useCallback((key: SectionKey, value: SectionData) => {
    setData(d => ({ ...d, [key]: value }));
    setDirty(d => new Set([...d, key]));
  }, []);
  const mutateField = useCallback((key: SectionKey, field: string, value: unknown) => {
    setData(d => ({ ...d, [key]: { ...(d[key] as unknown as EditableSectionData), [field]: value } as unknown as SectionData }));
    setDirty(d => new Set([...d, key]));
  }, []);
  /** The customer's payment channels changed: the section that carries them is unsaved. */
  const changeGateway = useCallback((next: GatewayConfig) => {
    setGateway(next);
    setDirty(d => new Set([...d, 'payment_methods' as SectionKey]));
  }, []);

  return { data, dirty, saving, globalLoading, gateway, changeGateway, save, reset, mutate, mutateField };
}
