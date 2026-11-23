import { Loader2 } from 'lucide-react';

/**
 * «اللايفات» (23 Nov 2026): what goes out when a live is announced or cancelled — the site's notice only, the notice and WhatsApp (the
 * default, as before), or WhatsApp only — whether the «بعد ساعتين» reminder is queued, and whether the lecturer is told. Each choice says how many
 * clients it reaches (counts from the server) before anything is sent.
 */
export type NoticeChannels = 'site' | 'both' | 'whatsapp';
export type NoticeChoice = { channels: NoticeChannels; reminder: boolean; lecturer: boolean };
export type Reach = { site: number; whatsapp: number; noPhone: number };

export const defaultNotice = (): NoticeChoice => ({ channels: 'both', reminder: true, lecturer: true });
/** The body the server takes. The reminder only exists for WhatsApp, and only an announcement has one. */
export const noticeBody = (choice: NoticeChoice, { cancel = false }: { cancel?: boolean } = {}) => ({
  channels: choice.channels, lecturer: choice.lecturer, ...(cancel ? {} : { reminder: choice.channels !== 'site' && choice.reminder }),
});
export const CHANNELS_LABEL: Record<string, string> = { site: 'إشعار على الموقع بس', both: 'إشعار + واتساب', whatsapp: 'واتساب بس' };

const count = (value: number | undefined, unit: string) => (value === undefined ? '…' : `${value} ${unit}`);

export function LiveNoticeChoice({ value, onChange, reach, loading = false, cancel = false }: {
  value: NoticeChoice; onChange: (next: NoticeChoice) => void; reach: Reach | null; loading?: boolean; cancel?: boolean;
}) {
  const options: Array<{ key: NoticeChannels; title: string; hint: string }> = [
    { key: 'both', title: CHANNELS_LABEL.both, hint: `يوصل ${count(reach?.site, 'عميل')} على الموقع و${count(reach?.whatsapp, 'عميل')} على الواتساب` },
    { key: 'site', title: CHANNELS_LABEL.site, hint: `يوصل ${count(reach?.site, 'عميل')} على الموقع — ومفيش ولا رسالة واتساب للعملاء` },
    { key: 'whatsapp', title: CHANNELS_LABEL.whatsapp, hint: `يوصل ${count(reach?.whatsapp, 'عميل')} على الواتساب — من غير إشعار على الموقع` },
  ];
  const whatsapp = value.channels !== 'site';
  return (
    <fieldset className="space-y-2 rounded-xl border border-slate-200 p-3 text-xs" aria-label={cancel ? 'إيه اللي يوصل للعملاء عن الإلغاء' : 'إيه اللي يوصل للعملاء'}>
      <legend className="flex items-center gap-1 px-1 font-bold text-slate-700">
        {cancel ? 'إزاي العملاء يعرفوا إن اللايف اتلغى' : 'إيه اللي يوصل للعملاء'} {loading && <Loader2 size={12} className="animate-spin" />}
      </legend>
      {options.map(option => (
        <label key={option.key} className={`flex cursor-pointer items-start gap-2 rounded-lg border px-3 py-2 ${value.channels === option.key ? 'border-rose-300 bg-rose-50' : 'border-slate-200'}`}>
          <input type="radio" name="live-notice-channels" className="mt-0.5" checked={value.channels === option.key} onChange={() => onChange({ ...value, channels: option.key })} />
          <span><span className="block font-extrabold text-slate-800">{option.title}</span><span className="block text-slate-500">{option.hint}</span></span>
        </label>
      ))}
      {reach && reach.noPhone > 0 && whatsapp && <p className="text-amber-700">{reach.noPhone} عميل من غير رقم واتساب — هيوصلهم الإشعار على الموقع بس.</p>}
      {!cancel && (
        <label className={`flex items-start gap-2 ${whatsapp ? '' : 'opacity-50'}`}>
          <input type="checkbox" className="mt-0.5" disabled={!whatsapp} checked={whatsapp && value.reminder} onChange={event => onChange({ ...value, reminder: event.target.checked })} />
          <span>ابعت تذكير واتساب قبل اللايف بساعتين{!whatsapp && ' (التذكير بيتبعت واتساب بس)'}</span>
        </label>
      )}
      <label className="flex items-start gap-2">
        <input type="checkbox" className="mt-0.5" checked={value.lecturer} onChange={event => onChange({ ...value, lecturer: event.target.checked })} />
        <span>{cancel ? 'بلّغ المحاضر إن اللايف اتلغى' : 'بلّغ المحاضر'}</span>
      </label>
    </fieldset>
  );
}
