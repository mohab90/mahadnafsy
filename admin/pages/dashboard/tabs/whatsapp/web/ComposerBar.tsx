import type { ReactNode, RefObject } from 'react';
import { BookmarkPlus, Clock, FileText, Loader2, Paperclip, Send, Smile, X } from 'lucide-react';
import type { NotifyFn } from '../../../../../types';
import { SuggestReplyButton } from '../../../../../components/WhatsAppChatTools';
import { VoiceNoteButton } from '../../../../../components/VoiceNoteButton';
import { ATTACH_ACCEPT, COMPOSER_ICON, EMOJIS, type Attachment, type Chat, type Template } from './waTypes';

type Props = {
  active: Chat | null;
  disabled: boolean;
  sending: boolean;
  draft: string;
  setDraft: (update: string | ((current: string) => string)) => void;
  /** A number typed for a chat that does not exist yet. */
  newPhone: string | null;
  canSchedule: boolean;
  attachment: Attachment | null;
  setAttachment: (value: Attachment | null) => void;
  fileInput: RefObject<HTMLInputElement | null>;
  onPickFile: (file: File | null) => void;
  showEmoji: boolean;
  setShowEmoji: (update: (value: boolean) => boolean) => void;
  showTemplates: boolean;
  setShowTemplates: (update: (value: boolean) => boolean) => void;
  templates: Template[] | null;
  fill: (body: string) => string;
  onInsertTemplate: (template: Template) => void;
  onSaveTemplate: () => void;
  onSchedule: () => void;
  onSend: () => void;
  /** The messages already scheduled for this chat, shown between the ready replies and the file waiting to go. */
  scheduled: ReactNode;
  notify: NotifyFn;
};

/** Under the thread: the ready replies, the file waiting to go, the emoji grid and the row of buttons around the text box. */
export default function ComposerBar(props: Props) {
  const { active, disabled, sending, draft, setDraft, newPhone, canSchedule, attachment, setAttachment, fileInput, onPickFile, showEmoji, setShowEmoji, showTemplates, setShowTemplates, templates, fill, onInsertTemplate, onSaveTemplate, onSchedule, onSend, scheduled, notify } = props;
  return (
    <>
      {showTemplates && (
        <div className="max-h-48 overflow-y-auto border-t border-gray-100 bg-gray-50 px-3 py-2">
          {!templates ? <Loader2 className="mx-auto animate-spin text-green-600" size={18} /> : (
            <div className="flex flex-wrap gap-1.5">
              {templates.map(template => (
                <button key={template.id} type="button" onClick={() => onInsertTemplate(template)} title={fill(template.body)}
                  className="rounded-lg border border-gray-200 bg-white px-2.5 py-1 text-xs text-gray-700 hover:border-green-400 hover:text-green-700">
                  {template.title}
                </button>
              ))}
              {draft.trim() && (
                <button type="button" onClick={onSaveTemplate}
                  className="flex items-center gap-1 rounded-lg border border-dashed border-green-400 px-2.5 py-1 text-xs text-green-700">
                  <BookmarkPlus size={12} /> احفظ الرسالة كقالب
                </button>
              )}
            </div>
          )}
        </div>
      )}
      {scheduled}
      {attachment && (
        <div className="flex items-center gap-2 border-t border-gray-100 bg-gray-50 px-3 py-2 text-xs text-gray-700">
          <Paperclip size={14} className="shrink-0 text-gray-500" />
          <span className="min-w-0 flex-1 truncate font-semibold">{attachment.voice ? '🎤 رسالة صوتية جاهزة للإرسال' : attachment.fileName}</span>
          <span className="shrink-0 text-gray-400">{Math.max(1, Math.round(attachment.size / 1024))} ك.ب</span>
          <button type="button" onClick={() => setAttachment(null)} aria-label="شيل المرفق" className="rounded-full p-1 text-gray-500 hover:bg-gray-200"><X size={14} /></button>
        </div>
      )}
      {showEmoji && (
        <div className="grid grid-cols-8 gap-1 border-t border-gray-100 bg-white px-3 py-2 text-xl" role="listbox" aria-label="الإيموجي">
          {EMOJIS.map(emoji => (
            <button key={emoji} type="button" onClick={() => setDraft(current => current + emoji)} className="rounded-lg p-1 hover:bg-gray-100">{emoji}</button>
          ))}
        </div>
      )}
      <footer className="flex items-end gap-1.5 border-t border-gray-100 bg-[#f0f2f5] p-2.5">
        <input ref={fileInput} type="file" hidden accept={ATTACH_ACCEPT} onChange={e => { void onPickFile(e.target.files?.[0] || null); e.target.value = ''; }} />
        <button type="button" onClick={() => setShowEmoji(value => !value)} title="إيموجي" aria-label="إيموجي" aria-expanded={showEmoji}
          className={`${COMPOSER_ICON} ${showEmoji ? 'bg-green-100 text-green-700' : 'text-gray-500 hover:bg-gray-200'}`}><Smile size={20} /></button>
        <button type="button" onClick={() => fileInput.current?.click()} disabled={disabled} title="إرفاق صورة أو ملف" aria-label="إرفاق صورة أو ملف"
          className={`${COMPOSER_ICON} text-gray-500 hover:bg-gray-200 disabled:opacity-40`}><Paperclip size={20} /></button>
        <VoiceNoteButton disabled={disabled} className={COMPOSER_ICON} onRecorded={note => setAttachment(note)} onError={message => notify('error', message)} />
        <button type="button" onClick={() => setShowTemplates(value => !value)} title="قوالب جاهزة" aria-label="قوالب جاهزة" aria-expanded={showTemplates}
          className={`${COMPOSER_ICON} ${showTemplates ? 'bg-green-100 text-green-700' : 'text-gray-500 hover:bg-gray-200'}`}><FileText size={20} /></button>
        {active && <SuggestReplyButton jid={active.jid} disabled={disabled} notify={notify} onReply={reply => setDraft(reply)} />}
        <textarea value={draft} onChange={e => setDraft(e.target.value)} rows={1} placeholder={disabled ? 'بيرجع يتصل…' : 'اكتب رسالة'}
          disabled={disabled}
          onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); onSend(); } }}
          className="max-h-32 min-h-[40px] flex-1 resize-y rounded-2xl border border-transparent bg-white px-4 py-2 text-sm focus:border-green-400 focus:outline-none disabled:bg-gray-50" />
        <button type="button" onClick={onSchedule} disabled={!draft.trim() || !canSchedule} title="جدولة الرسالة لوقت لاحق" aria-label="جدولة"
          className={`${COMPOSER_ICON} text-violet-600 hover:bg-violet-100 disabled:opacity-40`}><Clock size={20} /></button>
        <button type="button" onClick={onSend} disabled={disabled || sending || (!draft.trim() && !attachment) || (!active && !(newPhone || '').trim())} title="إرسال" aria-label="إرسال"
          className={`${COMPOSER_ICON} bg-green-600 text-white hover:bg-green-700 disabled:opacity-40`}>
          {sending ? <Loader2 className="animate-spin" size={20} /> : <Send size={20} className="rotate-180" />}
        </button>
      </footer>
    </>
  );
}
