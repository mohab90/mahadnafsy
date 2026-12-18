import { useEffect, useState } from 'react';
import { Activity, Bot, Radio, Megaphone, MessageCircle, Inbox, Send, Users } from 'lucide-react';
import { MessagingChannelsPanel } from './messaging/MessagingChannelsPanel';
import { WhatsappCampaignsPanel } from './messaging/WhatsappCampaignsPanel';
import { MyWhatsappChannelPanel } from './messaging/MyWhatsappChannelPanel';
import TeamInboxTab from './whatsapp/TeamInboxTab';
import { MessagesHealthPanel } from './messaging/MessagesHealthPanel';
import InboxBotPanel from './messaging/InboxBotPanel';
import PageAudiencePanel from './messaging/PageAudiencePanel';
import { AutoSendersPanel } from './messaging/AutoSendersPanel';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

type View = 'inbox' | 'channels' | 'senders' | 'campaigns' | 'mine' | 'health' | 'bot' | 'audience';

const VIEWS: { key: View; label: string; icon: typeof Radio; hint: string }[] = [
  { key: 'inbox', label: 'صندوق الرسائل', icon: Inbox, hint: 'واتساب الشركة والماسنجر والانستجرام' },
  { key: 'mine', label: 'واتسابي', icon: MessageCircle, hint: 'اربط رقمك الشخصي' },
  { key: 'channels', label: 'قنوات المراسلة', icon: Radio, hint: 'أرقام الشركة والموظفين' },
  { key: 'senders', label: 'الإرسال التلقائي', icon: Send, hint: 'رقم خدمة العملاء ورقم الدقي، والرسايل اللي بتتبعت لوحدها' },
  { key: 'bot', label: 'البوت', icon: Bot, hint: 'رد آلي بالذكاء الاصطناعي من صندوق الرسائل' },
  { key: 'campaigns', label: 'حملات الواتساب', icon: Megaphone, hint: 'رسائل تسويقية مجدولة' },
  { key: 'audience', label: 'عملاء الصفحة', icon: Users, hint: 'اللي كلموا صفحة الفيسبوك والانستجرام، وإزاي توصلهم تاني' },
  { key: 'health', label: 'صحة الرسايل', icon: Activity, hint: 'اللي اتبعت واللي فشل وليه، وأنواع الرسايل المسموحة' },
];

/**
 * Messaging hub.
 *
 * Opens on the inbox: the recurring reason to come here is a customer waiting
 * on a reply, not configuration, which is done once. The admin panels enforce their own permissions server-side, so a
 * rep seeing the tabs but getting an empty list is the correct behaviour rather
 * than something to hide in the UI.
 */
export default function MessagingHubTab({ notify }: { notify: NotifyFn }) {
  // ?section=health opens a section directly: the «channel down» alert in the bell leads here (api/lib/channelHealth.js).
  const [view, setView] = useState<View>('inbox');
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get('section');
    if (VIEWS.some(item => item.key === asked)) setView(asked as View);
  }, []);

  return (
    <div className="space-y-4" dir="rtl">
      <div className="flex flex-wrap gap-2">
        {VIEWS.map(({ key, label, icon: Icon, hint }) => (
          <button
            key={key}
            onClick={() => setView(key)}
            title={hint}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-bold transition border ${
              view === key
                ? 'bg-emerald-600 text-white border-emerald-600'
                : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
            }`}
          >
            <Icon size={15} />{label}
          </button>
        ))}
      </div>

      {/* The same team inbox the sales bar opens (tabs/whatsapp/TeamInboxTab.tsx). */}
      {view === 'inbox' && <TeamInboxTab notify={notify} />}
      {view === 'mine' && <MyWhatsappChannelPanel notify={notify} />}
      {view === 'channels' && <MessagingChannelsPanel notify={notify} />}
      {view === 'senders' && <AutoSendersPanel notify={notify} onOpenChannels={() => setView('channels')} />}
      {view === 'campaigns' && <WhatsappCampaignsPanel notify={notify} />}
      {view === 'health' && <MessagesHealthPanel notify={notify} />}
      {view === 'bot' && <InboxBotPanel notify={notify} />}
      {view === 'audience' && <PageAudiencePanel notify={notify} onOpenCampaigns={() => setView('campaigns')} />}
    </div>
  );
}
