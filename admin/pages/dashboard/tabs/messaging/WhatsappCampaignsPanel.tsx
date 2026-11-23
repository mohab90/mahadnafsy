import { Megaphone, Plus, Loader2, AlertTriangle } from 'lucide-react';
import { CampaignComposer } from './campaigns/CampaignComposer';
import { CampaignPreview } from './campaigns/CampaignPreview';
import { CampaignRow } from './campaigns/CampaignRow';
import { connectedChannelsOf } from './campaigns/campaignModel';
import { useWhatsappCampaigns } from './campaigns/useWhatsappCampaigns';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/**
 * Composing and sending a WhatsApp campaign.
 *
 * The preview is the centre of this screen, not a nicety. A blast cannot be
 * recalled and a bad one costs the number its reputation, so sending is
 * deliberately two steps: see exactly who receives it and who does not, then
 * commit.
 */
export function WhatsappCampaignsPanel({ notify }: { notify: NotifyFn }) {
  const c = useWhatsappCampaigns(notify);
  const connectedChannels = connectedChannelsOf(c.channels);

  return (
    <div className="space-y-5" dir="rtl">
      <div className="bg-gradient-to-l from-emerald-600 to-teal-600 rounded-2xl p-5 text-white flex items-start justify-between gap-3 flex-wrap">
        <div>
          <h2 className="text-xl font-bold flex items-center gap-2"><Megaphone size={22} />حملات الواتساب</h2>
          <p className="text-emerald-50 text-sm mt-1">رسائل تسويقية مجدولة بإيقاع آمن على الرقم</p>
          {c.optOuts !== null && <p className="text-emerald-100 text-xs mt-1">{c.optOuts} رقم طلبوا يوقفوا الرسائل — مش بيتبعتلهم.</p>}
        </div>
        <button
          onClick={() => c.setShowNew(v => !v)}
          className="flex items-center gap-2 px-4 py-2 bg-white/15 hover:bg-white/25 rounded-xl text-sm font-bold transition"
        >
          <Plus size={16} />حملة جديدة
        </button>
      </div>

      {connectedChannels.length === 0 && !c.loading && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 flex items-start gap-3">
          <AlertTriangle size={18} className="text-amber-600 shrink-0 mt-0.5" />
          <p className="text-sm text-amber-800">
            مفيش أي قناة واتساب متصلة. اربط قناة من «قنوات المراسلة» واختبرها الأول، وبعدها الحملات هتقدر تشتغل.
          </p>
        </div>
      )}

      {c.showNew && (
        <CampaignComposer draft={c.draft} setDraft={c.setDraft} connectedChannels={connectedChannels} senders={c.senders} courses={c.courses}
          busy={c.busyId === 'new'} onCreate={() => void c.create()} onCancel={() => c.setShowNew(false)} />
      )}

      {/* Preview — the review step before anything is sent */}
      {c.preview && (
        <CampaignPreview data={c.preview.data} busy={c.busyId === c.preview.id} onClose={() => c.setPreview(null)} onSend={() => void c.send(c.preview!.id)} />
      )}

      {/* List */}
      {c.loading ? (
        <div className="bg-white border border-gray-200 rounded-2xl p-10 text-center text-gray-400">
          <Loader2 className="animate-spin mx-auto mb-2" size={22} />جاري التحميل...
        </div>
      ) : c.campaigns.length === 0 ? (
        <p className="text-sm text-gray-400 bg-white border border-gray-100 rounded-2xl p-8 text-center">
          مفيش حملات لسه
        </p>
      ) : (
        <div className="space-y-3">
          {c.campaigns.map(campaign => (
            <CampaignRow key={campaign.id} campaign={campaign} busy={c.busyId === campaign.id}
              recipients={c.recipients?.id === campaign.id ? c.recipients.data : null}
              onPreview={() => void c.runPreview(campaign.id)} onCancel={() => void c.cancel(campaign.id)}
              onRecipients={() => void c.showRecipients(campaign.id)} onRemove={() => void c.remove(campaign.id)} onCloseRecipients={() => c.setRecipients(null)} />
          ))}
        </div>
      )}
    </div>
  );
}
