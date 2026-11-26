import { useEffect, useState } from 'react';
import { Loader2, Users } from 'lucide-react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';

type Settings = { repVisibility: 'pool' | 'own'; autoAssign: boolean; signReplies: boolean; triageStaffIds: string[] };
type Agent = { id: string; name: string };
type Platform = { channel: { label: string; provider: string; status: string; displayNumber: string | null } | null; receives: boolean; webhookSecrets?: boolean | null; hint: string | null };
type Readiness = { whatsapp: Platform; messenger: Platform; instagram: Platform };
type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/**
 * Who sees what in the inbox: the rule the owner set on 26 Nov 2026, stated here (api/lib/inboxAccess.js), the agents it gives conversations
 * to, the one option left (signing replies), and whether each channel brings messages in.
 */
export function InboxVisibilitySettings({ notify, onSaved }: { notify: NotifyFn; onSaved: () => void }) {
  const [settings, setSettings] = useState<Settings | null>(null);
  const [canEdit, setCanEdit] = useState(false);
  const [busy, setBusy] = useState(false);
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [agents, setAgents] = useState<Agent[]>([]);

  useEffect(() => {
    mysqlAdmin.adminGet<{ settings: Settings; canEdit: boolean }>('/admin/team-inbox/settings')
      .then(result => { setSettings(result.settings); setCanEdit(result.canEdit); }, () => notify('error', 'تعذر تحميل إعدادات الصندوق'));
    mysqlAdmin.adminGet<Readiness>('/admin/team-inbox/readiness').then(setReadiness, () => {});
    mysqlAdmin.adminGet<Agent[]>('/admin/team-inbox/agents').then(setAgents, () => {});
  }, [notify]);

  const save = async (patch: Partial<Settings>) => {
    if (!settings) return;
    setBusy(true);
    try {
      const result = await mysqlAdmin.adminPut<{ settings: Settings; distributed: number }>('/admin/team-inbox/settings', { ...settings, ...patch });
      setSettings(result.settings);
      notify('success', result.distributed ? `اتحفظ — واتوزّع ${result.distributed} محادثة كانت مستنية` : 'اتحفظ');
      onSaved();
    } catch (error) { notify('error', error instanceof Error ? error.message : 'تعذر الحفظ'); }
    finally { setBusy(false); }
  };

  if (!settings) return <div className="flex items-center gap-2 rounded-2xl border border-gray-100 bg-white p-4 text-sm text-gray-500"><Loader2 size={14} className="animate-spin" /> بيحمّل الإعدادات…</div>;
  return (
    <div className="space-y-3 rounded-2xl border border-indigo-100 bg-white p-4 shadow-sm" dir="rtl">
      <h3 className="flex items-center gap-2 text-sm font-bold text-gray-800"><Users size={16} className="text-indigo-600" /> مين يشوف إيه في صندوق الرسائل</h3>
      {/* The rule since 26 Nov 2026 (api/lib/inboxAccess.js) — stated, not switched: the owner decided it. */}
      <ul className="list-disc space-y-1 ps-5 text-sm text-gray-700">
        <li>الصندوق مفتوح بس للي متعلّم عندهم «صندوق الرسائل» في الصلاحيات.</li>
        <li><b>الإدارة والمدير</b> بيشوفوا كل المحادثات، ومش بيتوزع عليهم محادثات.</li>
        <li><b>كل موظفة</b> بتشوف المحادثات اللي معاها بس — واتساب وماسنجر وانستجرام — ومحدش بيشوف محادثات التانية.</li>
        <li>كل محادثة جديدة بتروح تلقائي للي معاها أقل محادثات مفتوحة، والمدير يقدر يحوّل بينهم.</li>
      </ul>
      {agents.length > 0 && <p className="text-xs text-gray-500">اللي بيتوزع عليهم دلوقتي: {agents.map(agent => agent.name).join('، ')}</p>}
      <label className="flex items-start gap-2 border-t border-gray-100 pt-3 text-sm text-gray-700">
        <input type="checkbox" className="mt-1" checked={settings.signReplies} disabled={!canEdit || busy}
          onChange={event => void save({ signReplies: event.target.checked })} />
        <span>اسم الموظفة تحت كل رد للعميل (مثال: «— منى»)</span>
      </label>
      {readiness && (
        <div className="space-y-1 border-t border-gray-100 pt-3">
          <p className="text-xs font-bold text-gray-600">القنوات اللي بتوصّل رسايل للصندوق</p>
          {([['whatsapp', 'واتساب'], ['messenger', 'ماسنجر'], ['instagram', 'انستجرام']] as const).map(([key, label]) => {
            const item = readiness[key];
            const ok = item.receives && item.webhookSecrets !== false && !item.hint?.startsWith('القناة');
            return (
              <div key={key} className="flex flex-wrap items-start gap-2 text-xs">
                <span className={`mt-0.5 h-2 w-2 shrink-0 rounded-full ${ok ? 'bg-emerald-500' : 'bg-amber-500'}`} />
                <span className="font-bold text-gray-700">{label}</span>
                <span className="text-gray-500">{item.channel ? `${item.channel.label} (${item.channel.provider})` : 'مفيش قناة'}</span>
                {item.webhookSecrets === false && <span className="text-amber-700">أسرار الـ Webhook مش متحطة على السيرفر</span>}
                {item.hint && <span className="text-amber-700">{item.hint}</span>}
              </div>
            );
          })}
        </div>
      )}
      {busy && <p className="flex items-center gap-1 text-xs text-gray-500"><Loader2 size={12} className="animate-spin" /> بيحفظ…</p>}
    </div>
  );
}
