import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../../../../lib/mysqlapi';
import type { NotifyFn } from '../../../../../types';
import { promptDialog } from '../../../../../../shared/ui/promptDialog';
import { API, errorText, type Chat, type Template } from './waTypes';

/** Fills a template's {name} (the chat's first name) and {me} (the rep's name). */
export const fillTemplate = (body: string, chat: Pick<Chat, 'crmName' | 'name'> | null, me: string) => body
  .replace(/\{name\}/g, chat ? (chat.crmName || chat.name || '').split(' ')[0] : '')
  .replace(/\{me\}/g, me);

/** Ready replies: the team's saved answers (or a starting set), asked once when the panel is first opened, and «احفظ كقالب» for the message being written. */
export function useReplyTemplates(active: Chat | null, draft: string, setDraft: (update: (current: string) => string) => void, notify: NotifyFn) {
  const [showTemplates, setShowTemplates] = useState(false);
  const [templates, setTemplates] = useState<Template[] | null>(null);
  const [me, setMe] = useState('');

  useEffect(() => {
    if (!showTemplates || templates) return;
    mysqlAdmin.adminGet<{ templates: Template[]; me: string }>(`${API}/templates`)
      .then(result => { setTemplates(result.templates); setMe(result.me); }, error => notify('error', errorText(error)));
  }, [showTemplates, templates, notify]);

  const fill = (body: string) => fillTemplate(body, active, me);
  const insertTemplate = (template: Template) => setDraft(current => (current ? `${current}\n` : '') + fill(template.body));
  const saveAsTemplate = async () => {
    const body = draft.trim();
    if (!body) return;
    const title = await promptDialog({ title: 'احفظ كقالب', message: 'اسم القالب', placeholder: 'مثلاً: تفاصيل الكورس', confirmLabel: 'احفظ' });
    if (!title?.trim()) return;
    try {
      await mysqlAdmin.adminPost(`${API}/templates`, { title: title.trim(), body });
      setTemplates(null);
      notify('success', 'اتحفظ القالب');
    } catch (error) { notify('error', errorText(error)); }
  };

  return { showTemplates, setShowTemplates, templates, fill, insertTemplate, saveAsTemplate };
}
