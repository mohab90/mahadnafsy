import { useEffect, useMemo, useState } from 'react';
import { Clock, Flame, MessageCircle, Send, ThumbsUp, UserPlus, X } from 'lucide-react';
import { CAIRO_TIME_ZONE, cairoDateOnly } from '../../../../../shared/cairoDate';
import { useSiteData } from '../../../../context/SiteDataContext';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { Card } from '../ManagementHubTab';
import { isSalesJob } from '../../../../constants/permissions';
import { phoneShown } from '../../../../../shared/phoneDisplay';

/**
 * «المتابعات والتحفيز» of «فريق وتقارير المبيعات» (25 Nov 2026): the two parts of the old «مركز المبيعات» that are work, not figures — each rep's open leads of the
 * period (a page from the server with its count) and the team's motivation posts. Its leaderboard, team cards and targets were the same people's figures that the
 * ranking of the first view and «الأهداف والتوزيع» now draw.
 */
type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
type RepLead = { id: string; name?: string; phone?: string; status?: string; nextFollowUpDate?: string | null };
type MotivPost = { id: string; authorId: string; authorName: string; text: string; emoji: string; createdAt: string; likes: string[] };

const STATUS_COLOR: Record<string, string> = {
  new: 'bg-blue-100 text-blue-700', contacted: 'bg-indigo-100 text-indigo-700', interested: 'bg-yellow-100 text-yellow-700', converted: 'bg-green-100 text-green-700', lost: 'bg-red-100 text-red-700',
};
const STATUS_LABEL: Record<string, string> = { new: 'جديد', contacted: 'تم تواصل', interested: 'مهتم', converted: 'محول', lost: 'مفقود' };
const EMOJIS = ['🔥', '💪', '🏆', '🚀', '⭐', '🎯', '💡', '👏'];

/** One rep's open leads since the period's first day, a page from the server (GET /admin/leads/table) with the database's count. */
function RepLeadsCard({ staffId, staffName, createdFrom }: { staffId: string; staffName: string; createdFrom: string }) {
  const [state, setState] = useState<{ rows: RepLead[]; total: number } | null>(null);
  const [failed, setFailed] = useState(false);
  const today = cairoDateOnly();
  useEffect(() => {
    let alive = true;
    setState(null); setFailed(false);
    const query = new URLSearchParams({ assigned: staffId, pageSize: '30', page: '0', createdFrom });
    mysqlAdmin.adminGet<{ rows: RepLead[]; total: number }>(`/admin/leads/table?${query}`)
      .then(result => { if (alive) setState({ rows: result.rows || [], total: Number(result.total) || 0 }); })
      .catch(() => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [staffId, createdFrom]);
  if (state && state.total === 0) return null;
  return (
    <section className="overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
      <div className="flex items-center gap-3 border-b border-gray-100 p-3">
        <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-indigo-100 text-sm font-bold text-indigo-700">{staffName.slice(0, 2)}</span>
        <span className="font-extrabold text-gray-800">{staffName}</span>
        <span className="text-xs text-gray-400">
          {failed ? 'تعذّر تحميل الليدز' : state ? `(${state.total.toLocaleString('ar-EG-u-nu-latn')} ليد مفتوح${state.total > state.rows.length ? ` — أحدث ${state.rows.length}` : ''})` : 'بيحمّل…'}
        </span>
      </div>
      <div className="max-h-60 divide-y divide-gray-50 overflow-y-auto">
        {(state?.rows || []).map(lead => (
          <div key={lead.id} className="flex items-center gap-3 px-3 py-2 text-sm">
            <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${STATUS_COLOR[lead.status || 'new'] || 'bg-gray-100 text-gray-600'}`}>{STATUS_LABEL[lead.status || 'new'] || 'أخرى'}</span>
            <span className="flex-1 font-medium text-gray-700">{lead.name}</span>
            <span className="text-xs text-gray-400" dir="ltr">{phoneShown(lead.phone)}</span>
            {lead.nextFollowUpDate && String(lead.nextFollowUpDate).slice(0, 10) === today && (
              <span className="flex items-center gap-1 rounded-full bg-orange-100 px-2 py-0.5 text-xs text-orange-600"><Clock size={10} /> النهارده</span>
            )}
          </div>
        ))}
      </div>
    </section>
  );
}

export default function SalesFollowUpsAndPosts({ notify, from }: { notify: NotifyFn; from: string }) {
  // The team's messages are kept under /api/admin/kv, the administrator's alone: whoever else reads this page sees the follow-ups.
  const { staffMembers, isAdmin } = useSiteData();
  const team = useMemo(() => staffMembers.filter(s => isSalesJob(s.role) && s.status === 'active'), [staffMembers]);
  const [posts, setPosts] = useState<MotivPost[]>([]);
  const [text, setText] = useState('');
  const [emoji, setEmoji] = useState('🔥');

  useEffect(() => {
    if (!isAdmin) return;
    mysqlAdmin.adminGet<{ ok: boolean; data: MotivPost[] | null }>('/admin/kv/sales_motiv_posts')
      .then(res => { if (res.data) setPosts(res.data); })
      .catch(() => notify('error', 'تعذر تحميل رسائل الفريق من السيرفر'));
  }, [notify, isAdmin]);

  const persist = async (updated: MotivPost[]) => {
    try { await mysqlAdmin.adminPut('/admin/kv/sales_motiv_posts', updated); setPosts(updated); return true; }
    catch { notify('error', 'فشل حفظ رسائل الفريق على السيرفر'); return false; }
  };
  const add = async () => {
    if (!text.trim()) return;
    const post: MotivPost = { id: `mp-${Date.now()}`, authorId: 'admin', authorName: 'الإدارة', text: text.trim(), emoji, createdAt: new Date().toISOString(), likes: [] };
    if (await persist([post, ...posts])) { setText(''); notify('success', 'تم نشر الرسالة التحفيزية ✨'); }
  };
  const like = (id: string) => persist(posts.map(p => (p.id === id ? { ...p, likes: p.likes.includes('admin') ? p.likes.filter(x => x !== 'admin') : [...p.likes, 'admin'] } : p)));

  return (
    <div className="grid gap-4 lg:grid-cols-5">
      <div className={isAdmin ? 'space-y-3 lg:col-span-3' : 'space-y-3 lg:col-span-5'}>
        <h3 className="flex items-center gap-2 text-sm font-extrabold text-gray-800"><UserPlus size={16} className="text-indigo-600" /> الليدز المفتوحة لكل سيلز من {from}</h3>
        {team.map(member => <RepLeadsCard key={member.id} staffId={member.id} staffName={member.name} createdFrom={from} />)}
        {!team.length && <p className="rounded-2xl border border-gray-200 bg-white py-10 text-center text-sm text-gray-400">مفيش سيلز نشطين</p>}
      </div>
      {isAdmin && <div className="space-y-3 lg:col-span-2">
        <Card title="رسالة تحفيزية للفريق" icon={<Flame size={16} className="text-orange-500" />}>
          <div className="mb-2 flex flex-wrap gap-1">
            {EMOJIS.map(item => (
              <button key={item} type="button" onClick={() => setEmoji(item)} className={`rounded-lg p-1.5 text-xl transition ${emoji === item ? 'scale-110 bg-indigo-100 ring-2 ring-indigo-400' : 'hover:bg-gray-50'}`}>{item}</button>
            ))}
          </div>
          <textarea value={text} onChange={event => setText(event.target.value)} placeholder="اكتب رسالة تحفيزية للفريق..."
            className="h-24 w-full resize-none rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-300" />
          <button type="button" onClick={() => void add()} disabled={!text.trim()}
            className="mt-2 flex items-center gap-1.5 rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white transition hover:bg-indigo-700 disabled:opacity-40"><Send size={14} /> نشر للفريق</button>
        </Card>
        {posts.length === 0 ? (
          <p className="rounded-2xl border border-gray-200 bg-white py-10 text-center text-sm text-gray-400"><MessageCircle size={28} className="mx-auto mb-2 opacity-40" />لسه مفيش رسائل</p>
        ) : posts.map(post => (
          <div key={post.id} className="flex items-start gap-3 rounded-2xl border border-gray-200 bg-white p-3 shadow-sm">
            <span className="text-2xl">{post.emoji}</span>
            <div className="flex-1">
              <p className="mb-1 flex items-center gap-2 text-xs"><b className="text-gray-800">{post.authorName}</b><span className="text-gray-400">{new Date(post.createdAt).toLocaleDateString('ar-EG-u-nu-latn', { timeZone: CAIRO_TIME_ZONE })}</span></p>
              <p className="text-sm leading-relaxed text-gray-700">{post.text}</p>
              <button type="button" onClick={() => void like(post.id)} className={`mt-1 flex items-center gap-1 text-xs ${post.likes.includes('admin') ? 'text-indigo-600' : 'text-gray-400 hover:text-indigo-500'}`}>
                <ThumbsUp size={13} fill={post.likes.includes('admin') ? 'currentColor' : 'none'} />{post.likes.length > 0 && post.likes.length}
              </button>
            </div>
            <button type="button" onClick={() => void persist(posts.filter(p => p.id !== post.id))} className="text-gray-300 hover:text-red-400" aria-label="امسح الرسالة"><X size={15} /></button>
          </div>
        ))}
      </div>}
    </div>
  );
}
