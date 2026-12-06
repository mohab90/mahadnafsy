import { CAIRO_TIME_ZONE } from '../../../../../../shared/cairoDate';

/** The rep's link to WhatsApp (api/lib/whatsappWeb.js): where it stands, and the QR to scan while it is being linked. */
export type WaState = {
  status: 'disconnected' | 'connecting' | 'linking' | 'connected' | 'reconnecting' | 'logged_out';
  qr: string | null; phone: string | null; name: string | null; lastError?: string | null;
  sentToday?: number; dailyLimit?: number;
};
export type Interest = { score: number; level: 'hot' | 'warm' | 'cold' | 'lost'; label: string; reasons: string[] };
export type Chat = {
  jid: string; phone: string | null; name: string | null; lastMessage: string | null; lastAt: string | null; unread: number;
  leadId: string | null; subscriberId: string | null; crmName: string | null; clientCode: string | null;
  /** Who wrote last, and how far the rep's last message got (api/routes/whatsapp-web.js). */
  lastFromMe?: boolean | null; lastStatus?: string | null;
  interestLevel?: Interest['level'] | null; interestScore?: number | null;
  /** The course the person is about: a lead's first interest, or a client's course (api/lib/whatsappContext.js). */
  courseLabel?: string | null;
};
export type Message = { id: number; waId: string; fromMe: boolean; sentBySystem: boolean; body: string; kind: string; status?: string | null; sentAt: string };
export type Template = { id: string; title: string; body: string };
export type StatRow = { staffId: string; staffName: string | null; day: string; sentBySystem: number; sentFromPhone: number; received: number };
/** A file waiting to go, or a recorded voice note (voice: sent as a WhatsApp voice message). */
export type Attachment = { fileName: string; mimeType: string; base64: string; size: number; voice?: boolean };

// The list's questions, in the order a rep asks them.
export const FILTERS = [
  { key: '', label: 'الكل' },
  { key: 'awaiting', label: 'مستني ردك' },
  { key: 'unread', label: 'مش مقرية' },
  { key: 'noreply', label: 'مردوش عليك' },
  { key: 'hot', label: 'مهتمين' },
  { key: 'unknown', label: 'مش في الداتا' },
] as const;
export const INTEREST_STYLE: Record<Interest['level'], string> = {
  hot: 'bg-red-100 text-red-700', warm: 'bg-amber-100 text-amber-700', cold: 'bg-gray-100 text-gray-600', lost: 'bg-gray-200 text-gray-500',
};
export const INTEREST_LABEL: Record<Interest['level'], string> = { hot: 'مهتم جداً', warm: 'مهتم', cold: 'بيسأل بس', lost: 'مش مهتم' };

export const API = '/staff/whatsapp-web';
export const errorText = (error: unknown) => (error instanceof Error ? error.message : 'حصل خطأ');
export const timeOf = (iso: string | null) => {
  if (!iso) return '';
  const date = new Date(iso);
  const sameDay = date.toDateString() === new Date().toDateString();
  return date.toLocaleString('ar-EG', sameDay
    ? { hour: 'numeric', minute: '2-digit', timeZone: CAIRO_TIME_ZONE }
    : { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', timeZone: CAIRO_TIME_ZONE });
};
export const COMPOSER_ICON = 'flex h-10 w-10 shrink-0 items-center justify-center rounded-full transition';
export const ATTACH_ACCEPT = 'image/jpeg,image/png,image/webp,video/mp4,video/quicktime,audio/*,application/pdf,text/plain,.doc,.docx,.xls,.xlsx,.ppt,.pptx';
// The server's cap (api/lib/inboxMedia.js): the signed-in body is 10 MB of JSON and base64 is a third larger than the file.
export const ATTACH_MAX_BYTES = 7 * 1024 * 1024;
export const EMOJIS = ['😀', '😊', '😂', '🙏', '👍', '👋', '🌿', '❤️', '🎉', '✅', '⭐', '📚', '📞', '💬', '🕐', '💳', '🤝', '😍', '🙌', '👏', '🔔', '📌', '✨', '💡'];
export const HEADER_ICON = 'flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-gray-500 hover:bg-gray-100';
export const chatTitle = (chat: Chat) => chat.crmName || chat.name || (chat.phone ? `+${chat.phone}` : 'محادثة');
