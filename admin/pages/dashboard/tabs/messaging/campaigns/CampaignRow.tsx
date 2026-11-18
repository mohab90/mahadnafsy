// One campaign on the list: its name, status and audience, the message, how far it got, the actions its status allows, and — on demand — who received it and who did not.
import { CheckCircle2, Eye, Loader2, Trash2, Users, XCircle } from 'lucide-react';
import type { WhatsappCampaign, WhatsappCampaignRecipient } from '../../../../../lib/mysqlapi';
import { audienceLabel, funnelSteps, isEditable, recipientLabel, RECIPIENT_STYLE, STATUS_STYLE, statusLabel } from './campaignModel';

type Props = {
  campaign: WhatsappCampaign; busy: boolean; recipients: WhatsappCampaignRecipient[] | null;
  onPreview: () => void; onCancel: () => void; onRecipients: () => void; onRemove: () => void; onCloseRecipients: () => void;
};

export function CampaignRow({ campaign, busy, recipients, onPreview, onCancel, onRecipients, onRemove, onCloseRecipients }: Props) {
  const editable = isEditable(campaign.status);
  return (
        <div className="bg-white border border-gray-200 rounded-xl p-4 space-y-3">
          <div className="flex items-start justify-between gap-3 flex-wrap">
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="font-bold text-gray-800 text-sm">{campaign.name}</span>
                <span className={`text-[11px] px-2 py-0.5 rounded font-bold ${STATUS_STYLE[campaign.status] || 'bg-gray-100 text-gray-600'}`}>
                  {statusLabel(campaign.status)}
                </span>
                <span className="text-[11px] bg-gray-100 text-gray-600 px-2 py-0.5 rounded">
                  {audienceLabel(campaign.audience)}
                </span>
              </div>
              <p className="text-xs text-gray-500 mt-1 line-clamp-2 whitespace-pre-wrap">{campaign.message_template}</p>
            </div>
            {campaign.status === 'sent' && (
              <CheckCircle2 size={18} className="text-emerald-500 shrink-0" />
            )}
          </div>

          {campaign.recipient_count > 0 && <CampaignFunnel campaign={campaign} />}

          <div className="flex flex-wrap gap-2">
            {editable && (
              <button
                onClick={onPreview} disabled={busy}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 text-emerald-700 rounded-lg text-xs font-bold hover:bg-emerald-100 transition disabled:opacity-40"
              >
                {busy ? <Loader2 size={12} className="animate-spin" /> : <Eye size={12} />}معاينة وإرسال
              </button>
            )}
            {campaign.status === 'sending' && (
              <button
                onClick={onCancel} disabled={busy}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-red-50 text-red-600 rounded-lg text-xs font-bold hover:bg-red-100 transition disabled:opacity-40"
              >
                <XCircle size={12} />إيقاف الإرسال
              </button>
            )}
            {campaign.recipient_count > 0 && (
              <button
                onClick={onRecipients} disabled={busy}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-sky-50 text-sky-700 rounded-lg text-xs font-bold hover:bg-sky-100 transition disabled:opacity-40"
              >
                <Users size={12} />مين استلم ومين لأ
              </button>
            )}
            {editable && (
              <button
                onClick={onRemove} disabled={busy}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-50 text-gray-500 rounded-lg text-xs font-bold hover:bg-gray-100 transition disabled:opacity-40"
              >
                <Trash2 size={12} />حذف
              </button>
            )}
          </div>

          {/* Per-recipient outcome — answers "why didn't Ahmed get it?" */}
          {recipients && (
            <div className="border-t border-gray-100 pt-3 space-y-2">
              <div className="flex items-center justify-between">
                <p className="text-xs font-bold text-gray-600">
                  {recipients.length} مستقبل
                </p>
                <button onClick={onCloseRecipients} className="text-xs text-gray-400 hover:text-gray-700">
                  إغلاق
                </button>
              </div>
              <div className="max-h-64 overflow-y-auto space-y-1">
                {recipients.map(row => (
                  <div key={row.id} className="flex items-center justify-between gap-2 text-xs bg-gray-50 rounded-lg px-3 py-1.5">
                    <span className="text-gray-700 truncate">{row.name || row.phone}</span>
                    <span className="flex items-center gap-2 shrink-0">
                      {row.skip_reason && <span className="text-gray-400">{row.skip_reason}</span>}
                      {row.last_error && !row.skip_reason && (
                        <span className="text-red-500 truncate max-w-[12rem]" title={row.last_error}>
                          {row.last_error}
                        </span>
                      )}
                      {row.replied ? <span className="px-1.5 py-0.5 rounded bg-violet-100 text-violet-700 font-bold">رد</span>
                        : row.was_read ? <span className="text-sky-600 font-bold" title="اتقرت">✓✓ اتقرت</span>
                          : row.delivered ? <span className="text-gray-500" title="وصلت">✓✓ وصلت</span> : null}
                      <span className={`px-2 py-0.5 rounded font-bold ${RECIPIENT_STYLE[row.status] || 'bg-gray-100 text-gray-600'}`}>
                        {recipientLabel(row.status)}
                      </span>
                    </span>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
  );
}

/** How far the campaign got, each step a share of who it was sent to (campaignModel.ts funnelSteps). */
function CampaignFunnel({ campaign }: { campaign: WhatsappCampaign }) {
  return (
    <div className="space-y-1.5">
      <div className="grid grid-cols-4 gap-2">
        {funnelSteps(campaign).map(step => (
          <div key={step.label} className="rounded-lg bg-gray-50 px-2 py-1.5">
            <div className="flex items-baseline justify-between gap-1">
              <span className="text-[10px] font-bold text-gray-500">{step.label}</span>
              <span className="text-[10px] tabular-nums text-gray-400">{step.note}</span>
            </div>
            <p className="text-sm font-black tabular-nums text-gray-900">{step.value}</p>
            <div className="mt-1 h-1 rounded-full bg-gray-200 overflow-hidden">
              <div className={`h-full ${step.tone}`} style={{ width: `${step.width}%` }} />
            </div>
          </div>
        ))}
      </div>
      {(campaign.fail_count > 0 || campaign.skipped_count > 0) && (
        <p className="text-[11px] text-gray-500">
          {campaign.fail_count > 0 && <span className="text-red-600">فشلت {campaign.fail_count}</span>}
          {campaign.fail_count > 0 && campaign.skipped_count > 0 && ' · '}
          {campaign.skipped_count > 0 && <span>مستبعدين {campaign.skipped_count} (ألغوا الاشتراك أو رقم غلط أو مكرر)</span>}
        </p>
      )}
    </div>
  );
}
