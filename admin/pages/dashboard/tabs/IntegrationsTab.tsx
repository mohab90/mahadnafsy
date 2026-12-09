import { lazy } from 'react';
import { Bot, CreditCard, Mail, Megaphone, MessageSquareText, Settings2, Shield, Target, Zap } from 'lucide-react';
import type { NotifyFn } from '../../../types';
import { SectionedTab, type TabSection } from './SectionedTab';

/**
 * The seven places the institute connects to something outside itself.
 *
 * They were seven entries in the settings menu — payment gateways, OTP, email,
 * SMS, the AI messaging agent, AI settings, webhooks — each its own screen with
 * one card on it. Somebody setting the institute up visited all seven and had
 * no way to see which were configured without opening each in turn.
 *
 * Nothing here re-implements them: every section is the component that was
 * already behind that menu entry. The permissions are the ones each screen
 * carried before, so bringing them together hands nobody a setting they could
 * not open before.
 */

const PaymentSettingsTab = lazy(() => import('./PaymentSettingsTab'));
const OtpSettingsTab = lazy(() => import('./OtpSettingsTab'));
const EmailSettingsTab = lazy(() => import('./EmailSettingsTab'));
const SmsSettingsTab = lazy(() => import('./SmsSettingsTab'));
const WebhooksTab = lazy(() => import('./WebhooksTab'));
const MessagingAgentTab = lazy(() => import('./MessagingAgentTab'));
const InboxBotPanel = lazy(() => import('./messaging/InboxBotPanel'));
const AdminAiSettingsTab = lazy(() => import('./AdminAiSettingsTab'));
const MetaCapiSettingsTab = lazy(() => import('./MetaCapiSettingsTab'));
const GoogleAdsSettingsTab = lazy(() => import('./GoogleAdsSettingsTab'));
const AdFunnelTab = lazy(() => import('./AdFunnelTab'));

export const INTEGRATION_SECTIONS: TabSection[] = [
  { id: 'payment', label: 'بوابات الدفع', icon: CreditCard, permission: 'manage_settings', Component: PaymentSettingsTab },
  { id: 'otp', label: 'أكواد الدخول وSMS', icon: Shield, permission: 'manage_security', Component: OtpSettingsTab },
  { id: 'email', label: 'البريد الإلكتروني', icon: Mail, permission: 'manage_settings', Component: EmailSettingsTab },
  { id: 'sms', label: 'الرسائل النصية', icon: MessageSquareText, permission: 'manage_channel_settings', Component: SmsSettingsTab },
  // The bot that answers in صندوق الرسائل (lib/inboxBot.js). «agent» below is
  // the site's own assistant and the older per-channel switches.
  { id: 'bot', label: 'بوت الرد على العملاء', icon: Bot, permission: 'manage_channel_settings', Component: InboxBotPanel },
  { id: 'agent', label: 'مساعد الموقع AI', icon: Bot, permission: 'manage_channel_settings', Component: MessagingAgentTab },
  { id: 'ai', label: 'إعدادات AI', icon: Settings2, permission: 'manage_ai_settings', Component: AdminAiSettingsTab },
  { id: 'webhooks', label: 'Webhooks', icon: Zap, permission: 'manage_settings', Component: WebhooksTab },
  // Admin-only like GET/PUT /api/admin/settings, where its token lives.
  { id: 'meta_capi', label: 'تتبّع إعلانات ميتا', icon: Target, permission: 'manage_settings', adminOnly: true, Component: MetaCapiSettingsTab },
  { id: 'google_ads', label: 'تتبّع إعلانات جوجل', icon: Target, permission: 'manage_settings', adminOnly: true, Component: GoogleAdsSettingsTab },
  // Admin-only like GET /api/admin/ad-funnel: where the visitors an ad brings stop, counted by the server.
  { id: 'ad_funnel', label: 'مسار زوار الإعلانات', icon: Megaphone, permission: 'manage_settings', adminOnly: true, Component: AdFunnelTab },
];

/** The retired menu keys, and the section each one now opens. */
export const RETIRED_INTEGRATION_TABS: Record<string, string> = {
  payment_settings: 'payment',
  otp_settings: 'otp',
  email_settings: 'email',
  sms_settings: 'sms',
  messaging_agent: 'agent',
  admin_ai_settings: 'ai',
  webhooks: 'webhooks',
};

export default function IntegrationsTab({ notify }: { notify: NotifyFn }) {
  return (
    <SectionedTab
      sections={INTEGRATION_SECTIONS}
      notify={notify}
      basePath="integrations"
      emptyMessage="لا توجد تكاملات مسموح لك بإدارتها."
    />
  );
}
