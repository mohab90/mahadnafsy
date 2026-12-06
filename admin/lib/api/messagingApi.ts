// Messaging channels, WhatsApp campaigns, inbox, notifications, automation. Spread into mysqlAdmin (lib/mysqlapi.ts); the names of the calls are unchanged.
import { apiFetch, A, post, patch, del, put } from './transport';
import type { MessagingChannelKind, MessagingChannel, WapilotInstance, MessagingChannelInput, WhatsappCampaign, WhatsappCampaignInput, WhatsappCampaignPreview, WhatsappCampaignRecipient, AR } from '../apiTypes';

export const messagingApi = {
  // ── Messaging channels: who a message is sent from ────────────────────────
  // Credentials go up but never come back down — the API returns hasCredentials,
  // never the values, so a compromised admin session cannot read a rep's token.
  listMessagingChannels:   (kind?: MessagingChannelKind) =>
    apiFetch<MessagingChannel[]>(`/admin/messaging/channels${kind ? `?kind=${kind}` : ''}`, {}, A),
  createMessagingChannel:  (data: MessagingChannelInput) =>
    apiFetch<MessagingChannel>('/admin/messaging/channels', { method: 'POST', body: JSON.stringify(data) }, A),
  updateMessagingChannel:  (id: string, data: Partial<MessagingChannelInput> & { isActive?: boolean; mergeCredentials?: boolean }) =>
    apiFetch<MessagingChannel>(`/admin/messaging/channels/${encodeURIComponent(id)}`, { method: 'PATCH', body: JSON.stringify(data) }, A),
  setDefaultMessagingChannel: (id: string) =>
    apiFetch<MessagingChannel>(`/admin/messaging/channels/${encodeURIComponent(id)}/default`, { method: 'POST' }, A),
  deleteMessagingChannel:  (id: string) =>
    apiFetch<AR>(`/admin/messaging/channels/${encodeURIComponent(id)}`, { method: 'DELETE' }, A),
  listWapilotInstances:    (apiKey: string) =>
    apiFetch<{ ok: boolean; instances: WapilotInstance[] }>("/admin/messaging/wapilot/instances", { method: "POST", body: JSON.stringify({ apiKey }) }, A),
  testMessagingChannel:    (id: string, to?: string, message?: string) =>
    apiFetch<{ ok: boolean; messageId?: string }>(`/messaging/channels/${encodeURIComponent(id)}/test`, { method: 'POST', body: JSON.stringify({ to, message }) }, A),
  getMyWhatsappChannel:    ()             => apiFetch<MessagingChannel | null>('/staff/me/whatsapp-channel', {}, A),
  saveMyWhatsappChannel:   (data: { provider?: string; label?: string; displayNumber?: string; credentials: Record<string, string>; mergeCredentials?: boolean }) =>
    apiFetch<MessagingChannel>('/staff/me/whatsapp-channel', { method: 'PUT', body: JSON.stringify(data) }, A),
  deleteMyWhatsappChannel: ()             => apiFetch<AR>('/staff/me/whatsapp-channel', { method: 'DELETE' }, A),
  // ── WhatsApp campaigns ────────────────────────────────────────────────────
  listWhatsappCampaigns:   ()             => apiFetch<WhatsappCampaign[]>('/admin/whatsapp-campaigns', {}, A),
  createWhatsappCampaign:  (data: WhatsappCampaignInput) =>
    apiFetch<WhatsappCampaign>('/admin/whatsapp-campaigns', { method: 'POST', body: JSON.stringify(data) }, A),
  deleteWhatsappCampaign:  (id: string) =>
    apiFetch<AR>(`/admin/whatsapp-campaigns/${encodeURIComponent(id)}`, { method: 'DELETE' }, A),
  previewWhatsappCampaign: (id: string) =>
    apiFetch<WhatsappCampaignPreview>(`/admin/whatsapp-campaigns/${encodeURIComponent(id)}/preview`, { method: 'POST' }, A),
  sendWhatsappCampaign:    (id: string) =>
    apiFetch<{ ok: boolean; queued: number; total?: number; skipped: number; estimatedMinutes: number; scheduled: boolean; startsAt: string | null }>(`/admin/whatsapp-campaigns/${encodeURIComponent(id)}/send`, { method: 'POST' }, A),
  cancelWhatsappCampaign:  (id: string) =>
    apiFetch<{ ok: boolean; stopped: number }>(`/admin/whatsapp-campaigns/${encodeURIComponent(id)}/cancel`, { method: 'POST' }, A),
  whatsappCampaignRecipients: (id: string) =>
    apiFetch<WhatsappCampaignRecipient[]>(`/admin/whatsapp-campaigns/${encodeURIComponent(id)}/recipients`, {}, A),
  replyInThread:           (data: { leadId?: string; subscriberId?: string; message: string; via?: "whatsapp" | "messenger" }) =>
    apiFetch<{ ok: boolean; id: string; channelId: string | null }>("/admin/messaging/inbox/reply", { method: "POST", body: JSON.stringify(data) }, A),
  listAllContactMessages:  ()             => apiFetch<AR[]>('/admin/contact-messages', {}, A),
  listAllAutomationWorkflows: ()          => apiFetch<AR[]>('/admin/automation-workflows', {}, A),
  // ── Contact Messages ──
  updateContactMessage: (id: string, status: string, adminNote?: string) => patch(`/admin/contact-messages/${id}`, { status, adminNote }),
  deleteContactMessage: (id: string) => del(`/admin/contact-messages/${id}`),
  // ── Automation Workflows ──
  saveAutomationWorkflow:   (o: AR) => post('/admin/automation-workflows', o),
  deleteAutomationWorkflow: (id: string) => del(`/admin/automation-workflows/${id}`),
  // ── Inbox ──
  saveInboxConversation:   (o: AR) => post('/admin/inbox', o),
  deleteInboxConversation: (id: string) => del(`/admin/inbox/${id}`),
  saveNotifications: (data: unknown[]) => put('/admin/notification-settings', data),
  getNotificationSettings: () => apiFetch<AR[]>('/admin/notification-settings', {}, A),
  getWhatsAppConfig: () => apiFetch<{ provider: 'meta' | 'green-api'; instanceId: string; hasToken: boolean; metaPhoneId: string; hasMetaToken: boolean }>('/admin/whatsapp-config', {}, A),
  // Accepts the full config (provider + the relevant creds). Blank secrets are kept
  // server-side, so the form needn't re-send tokens it doesn't change.
  saveWhatsAppConfig: (cfg: { provider?: 'meta' | 'green-api'; instanceId?: string; apiToken?: string; metaPhoneId?: string; metaToken?: string }) =>
    put('/admin/whatsapp-config', cfg),
  getFbLeadConfig: () => apiFetch<Record<string, unknown>>('/admin/facebook-lead-ads-config', {}, A),
  saveFbLeadConfig: (cfg: Record<string, unknown>) =>
    apiFetch<{ ok: boolean }>('/admin/facebook-lead-ads-config', { method: 'PUT', body: JSON.stringify(cfg) }, A),
  // ── Notifications ──
  getNotifications: () => apiFetch<{ rows: AR[]; unread: number; digest?: Array<{ type: string; unread: number }> }>('/admin/notifications', {}, A),
  markAllNotificationsRead: () => apiFetch<{ ok: boolean }>('/admin/notifications/read-all', { method: 'PATCH', body: '{}' }, A),
  markNotificationRead: (id: string) => apiFetch<{ ok: boolean }>(`/admin/notifications/${id}/read`, { method: 'PATCH', body: '{}' }, A),
  deleteNotification: (id: string) => apiFetch<{ ok: boolean }>(`/admin/notifications/${id}`, { method: 'DELETE' }, A),
};
