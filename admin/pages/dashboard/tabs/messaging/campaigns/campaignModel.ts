// «حملات الواتساب»: the words, the draft a campaign starts from, what a draft becomes when it is sent to the server, the line that tells how a send went, and the
// funnel of a campaign. Pure, so each is tested (api/tests/whatsappCampaignModelPinned.test.js). The audience itself is the server's: it is previewed before it is sent.
import { cairoInputToUtc } from '../../../../../../shared/cairoDate';
import type { WhatsappCampaign, WhatsappCampaignInput, MessagingChannel } from '../../../../../lib/mysqlapi';
import { BRANCH_LABELS_AR } from '../../../../../../shared/branchLabels';
import { templatePreview, type TemplateChoice } from '../CampaignTemplatePicker';

export const STATUS_LABEL: Record<WhatsappCampaign['status'], string> = {
  draft: 'مسودة', scheduled: 'مجدولة', sending: 'جاري الإرسال',
  sent: 'تم الإرسال', failed: 'فشلت', cancelled: 'ملغاة',
};
export const STATUS_STYLE: Record<WhatsappCampaign['status'], string> = {
  draft: 'bg-gray-100 text-gray-600',
  scheduled: 'bg-blue-100 text-blue-700',
  sending: 'bg-amber-100 text-amber-700',
  sent: 'bg-emerald-100 text-emerald-700',
  failed: 'bg-red-100 text-red-700',
  cancelled: 'bg-gray-200 text-gray-500',
};

export const RECIPIENT_LABEL: Record<string, string> = {
  queued: 'في الطابور', sent: 'وصلت', failed: 'فشلت', skipped: 'مستبعد',
};
export const RECIPIENT_STYLE: Record<string, string> = {
  queued: 'bg-blue-100 text-blue-700',
  sent: 'bg-emerald-100 text-emerald-700',
  failed: 'bg-red-100 text-red-700',
  skipped: 'bg-gray-200 text-gray-600',
};

export const AUDIENCE_LABEL: Record<string, string> = {
  leads: 'العملاء المحتملون', subscribers: 'المشتركون', all: 'الكل',
  manual: 'قائمة يدوية', segment: 'شريحة مخصصة',
};

const own = (map: Record<string, string>, key: string): string | undefined => (Object.prototype.hasOwnProperty.call(map, key) ? map[key] : undefined);
/** A word for a status the screen has a word for; one it does not (a new status on the server) is shown as it is, never blank or «undefined». */
export const statusLabel = (status: string): string => own(STATUS_LABEL, status) ?? status;
export const recipientLabel = (status: string): string => own(RECIPIENT_LABEL, status) ?? status;
export const audienceLabel = (audience: string): string => own(AUDIENCE_LABEL, audience) ?? audience;

/** Only a draft, a scheduled or a failed campaign may be previewed, sent again or deleted; one that is sending or sent is history. */
export const isEditable = (status: string): boolean => ['draft', 'scheduled', 'failed'].includes(status);

export type CampaignDraft = {
  name: string; messageTemplate: string; audience: WhatsappCampaign['audience'];
  channelId: string; throttlePerMinute: number; scheduledAt: string;
  // The company number on the official API sends approved templates only.
  mode: 'template' | 'text'; template: TemplateChoice;
  status: string; source: string; courseId: string;
  // The branch of the audience («الدقي» sends from the Dokki number by default); empty: every branch.
  branchId: string;
};
export const NEW_DRAFT: CampaignDraft = {
  name: '', messageTemplate: '', audience: 'leads', channelId: '', throttlePerMinute: 60, scheduledAt: '',
  mode: 'template', template: null, status: '', source: '', courseId: '', branchId: '',
};
/** What a created campaign empties from the form: the campaign itself, not the channel, the audience or the pace the desk had chosen. */
export const afterCreate = (draft: CampaignDraft): CampaignDraft => ({ ...draft, name: '', messageTemplate: '', scheduledAt: '', template: null, status: '', source: '', courseId: '' });

/** What the server is sent for a draft — or the sentence that says what is missing (the name, the template, the text), in that order. */
export function campaignRequest(draft: CampaignDraft): { error: string } | { payload: WhatsappCampaignInput } {
  if (!draft.name.trim()) return { error: 'اسم الحملة مطلوب' };
  const template = draft.mode === 'template' ? draft.template : null;
  if (draft.mode === 'template' && !template) return { error: 'اختار القالب' };
  const messageTemplate = template ? templatePreview(template) : draft.messageTemplate.trim();
  if (!messageTemplate) return { error: 'نص الرسالة مطلوب' };
  const audienceFilter: Record<string, string> = {};
  if (draft.status.trim()) audienceFilter.status = draft.status.trim();
  if (draft.source.trim()) audienceFilter.source = draft.source.trim();
  if (draft.courseId) audienceFilter.courseId = draft.courseId;
  if (draft.branchId) audienceFilter.branchId = draft.branchId;
  return {
    payload: {
      name: draft.name.trim(),
      messageTemplate,
      templateName: template?.name || null,
      templateLanguage: template?.language || null,
      templateParams: template?.params || [],
      audienceFilter: Object.keys(audienceFilter).length ? audienceFilter : undefined,
      audience: draft.audience,
      channelId: draft.channelId || null,
      throttlePerMinute: draft.throttlePerMinute,
      // Typed on the Cairo clock. The sender reads scheduled_at as UTC, so
      // stored as typed, a campaign set for 20:00 went out at 23:00.
      scheduledAt: draft.scheduledAt ? cairoInputToUtc(draft.scheduledAt) : null,
    },
  };
}

/** The line after a send: to how many, in batches, when it starts and how long it takes. */
export function sendMessage(result: { scheduled?: boolean; total?: number; queued: number; estimatedMinutes: number }): string {
  const people = (result.total ?? result.queued).toLocaleString('ar-EG-u-nu-latn');
  return result.scheduled
    ? `اتجدولت لـ ${people} شخص على دفعات — هتبدأ في الموعد المحدد وتاخد ${result.estimatedMinutes} دقيقة تقريباً`
    : `بتتبعت لـ ${people} شخص على دفعات — هتخلص خلال ${result.estimatedMinutes} دقيقة تقريباً`;
}

/** Channels a campaign may go out from: the company's own numbers, connected and switched on — never an employee's own WhatsApp. */
export const connectedChannelsOf = (channels: MessagingChannel[]): MessagingChannel[] => channels.filter(c => c.isConnected && c.is_active === 1 && c.owner_staff_id == null);

export const DOKKI_BRANCH_ID = 'branch-daqqi';
/** The branches an audience can be limited to (the ids the leads and clients are filed under). */
export const BRANCH_FILTER: { value: string; label: string }[] = [
  { value: '', label: 'كل الفروع' },
  { value: DOKKI_BRANCH_ID, label: BRANCH_LABELS_AR.DAQQI },
  { value: 'branch-online-egypt', label: BRANCH_LABELS_AR.ONLINE_EGYPT },
  { value: 'branch-online-saudi', label: BRANCH_LABELS_AR.ONLINE_SAUDI },
  { value: 'branch-online-abroad', label: BRANCH_LABELS_AR.ONLINE_ABROAD },
  { value: 'branch-tagamoa', label: BRANCH_LABELS_AR.TAGAMOA },
];

export type CampaignSenders = { customerServiceChannelId: string | null; dokkiChannelId: string | null };
/** The number a campaign goes from when none is picked — the server's own rule: Dokki's number for Dokki's branch, customer service's for anyone else (null: the company's default). */
export const defaultChannelId = (branchId: string, senders: CampaignSenders | null): string | null =>
  (branchId === DOKKI_BRANCH_ID ? senders?.dokkiChannelId : senders?.customerServiceChannelId) || null;

/** How a number is named in the «يتبعت من» choice: its name, its number and which of the two it is. */
export function senderOptionLabel(channel: Pick<MessagingChannel, 'id' | 'label' | 'display_number'>, senders: CampaignSenders | null): string {
  const role = channel.id === senders?.customerServiceChannelId ? 'رقم خدمة العملاء' : channel.id === senders?.dokkiChannelId ? 'رقم الدقي' : '';
  return (role ? role + ' — ' : '') + channel.label + (channel.display_number ? ' (' + channel.display_number + ')' : '');
}

/**
 * How far the campaign got: queued → sent → delivered → read → replied, each as a share of who it was sent to. Delivered and read are WhatsApp's own
 * receipts; replied is the customer writing back to the company number after the message went out. The first step is a share of the recipients.
 */
export function funnelSteps(campaign: Pick<WhatsappCampaign, 'sent_count' | 'delivered_count' | 'read_count' | 'replied_count' | 'recipient_count'>) {
  const sent = campaign.sent_count;
  const share = (n: number) => (sent > 0 ? Math.round((n / sent) * 100) : 0);
  return [
    { label: 'اتبعتت', value: sent, tone: 'bg-emerald-500', note: `من ${campaign.recipient_count}`, width: campaign.recipient_count ? Math.round((sent / campaign.recipient_count) * 100) : 0 },
    { label: 'وصلت', value: campaign.delivered_count || 0, tone: 'bg-teal-500', note: `${share(campaign.delivered_count || 0)}%`, width: share(campaign.delivered_count || 0) },
    { label: 'اتقرت', value: campaign.read_count || 0, tone: 'bg-sky-500', note: `${share(campaign.read_count || 0)}%`, width: share(campaign.read_count || 0) },
    { label: 'ردوا', value: campaign.replied_count || 0, tone: 'bg-violet-500', note: `${share(campaign.replied_count || 0)}%`, width: share(campaign.replied_count || 0) },
  ];
}
