import { useState } from 'react';
import type { SubscriberItem } from '../../../../types';
import { BLANK_CONVERT_FORM, convertClient, type ConvertForm } from './convertClient';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

interface Deps {
  notify: NotifyFn;
  updateSubscriber: (s: SubscriberItem, only?: string[]) => Promise<boolean>;
  patchRows: React.Dispatch<React.SetStateAction<SubscriberItem[]>>;
  reloadSubscribers: () => Promise<void>;
  reloadLeads: () => Promise<void>;
  physicalBranch: { key: string; label: string };
}

/**
 * The «تحويل» dialog of a client row: the client, what was chosen and answered, and the save. Opening it starts from a blank form; closing it leaves
 * the form as it was (the next opening blanks it).
 */
export function useConvertDialog({ notify, updateSubscriber, patchRows, reloadSubscribers, reloadLeads, physicalBranch }: Deps) {
  const [row, setRow] = useState<SubscriberItem | null>(null);
  const [form, setForm] = useState<ConvertForm>(BLANK_CONVERT_FORM);
  const [saving, setSaving] = useState(false);

  const open = (client: SubscriberItem) => { setRow(client); setForm(BLANK_CONVERT_FORM); };
  const set = <K extends keyof ConvertForm>(field: K) => (value: ConvertForm[K]) => setForm(prev => ({ ...prev, [field]: value }));
  const confirm = async () => {
    if (!row) return;
    setSaving(true);
    try {
      await convertClient({ row, form, updateSubscriber, patchRows, reloadSubscribers, reloadLeads, notify, physicalBranch, close: () => setRow(null) });
    } catch (err: unknown) {
      notify('error', '❌ فشل التحويل: ' + (err instanceof Error ? err.message : String(err)));
    } finally {
      setSaving(false);
    }
  };
  return { row, form, saving, open, close: () => setRow(null), set, confirm };
}
