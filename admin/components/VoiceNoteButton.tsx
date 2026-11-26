import { useEffect, useRef, useState } from 'react';
import { Mic, Square, X } from 'lucide-react';
import { webmOpusToOgg } from '../lib/webmOpusToOgg';

/** A recorded voice note, ready to send like any attachment (the server makes it a WhatsApp voice message: api/lib/inboxMedia.js). */
export type VoiceNote = { fileName: string; mimeType: string; base64: string; size: number; voice: true };

const MAX_SECONDS = 180;
// What this browser records: Opus in Ogg or WebM (Chrome, Firefox, Edge), AAC in MP4 (Safari).
const PREFERRED = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/webm'];

function toBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(blob);
  });
}

/**
 * The microphone beside the text box (26 Nov 2026, «مش بقدر ابعت … فويس»): press to record, press again to keep it, × to throw it away.
 * The note waits beside the box like a file and goes with «إرسال».
 */
export function VoiceNoteButton({ disabled, onRecorded, onError, className = '' }: {
  disabled?: boolean; onRecorded: (note: VoiceNote) => void; onError: (message: string) => void; className?: string;
}) {
  const [seconds, setSeconds] = useState<number | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const chunks = useRef<Blob[]>([]);
  const keep = useRef(true);
  const timer = useRef<number | null>(null);

  const stopTracks = () => { recorder.current?.stream.getTracks().forEach(track => track.stop()); };
  const clearTimer = () => { if (timer.current) window.clearInterval(timer.current); timer.current = null; };
  useEffect(() => () => { clearTimer(); stopTracks(); }, []);

  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') { onError('المتصفح ده مش بيسجل صوت'); return; }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true } });
      const mimeType = PREFERRED.find(type => MediaRecorder.isTypeSupported(type)) || '';
      const rec = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
      chunks.current = []; keep.current = true;
      rec.ondataavailable = event => { if (event.data.size) chunks.current.push(event.data); };
      rec.onstop = async () => {
        clearTimer(); stopTracks(); setSeconds(null);
        if (!keep.current || !chunks.current.length) return;
        let type = (rec.mimeType || mimeType || 'audio/webm').split(';')[0];
        let blob = new Blob(chunks.current, { type });
        // Chrome and Edge record WebM: repacked here as Ogg, which WhatsApp plays as a voice message (lib/webmOpusToOgg.ts).
        if (type === 'audio/webm') {
          const ogg = webmOpusToOgg(new Uint8Array(await blob.arrayBuffer()));
          if (ogg) { type = 'audio/ogg'; blob = new Blob([ogg], { type }); }
        }
        const base64 = await toBase64(blob).catch(() => '');
        if (!base64) { onError('تعذّر حفظ التسجيل'); return; }
        onRecorded({ fileName: `voice.${type.includes('mp4') ? 'm4a' : type.includes('ogg') ? 'ogg' : 'webm'}`, mimeType: type, base64, size: blob.size, voice: true });
      };
      recorder.current = rec;
      rec.start(1000);
      setSeconds(0);
      timer.current = window.setInterval(() => setSeconds(value => {
        const next = (value ?? 0) + 1;
        if (next >= MAX_SECONDS) rec.stop();
        return next;
      }), 1000);
    } catch { onError('اسمح للمتصفح يستخدم المايك عشان تسجّل'); }
  };
  const stop = (save: boolean) => { keep.current = save; if (recorder.current?.state === 'recording') recorder.current.stop(); };

  if (seconds === null) {
    return (
      <button type="button" onClick={() => { void start(); }} disabled={disabled} title="تسجيل رسالة صوتية" aria-label="تسجيل رسالة صوتية"
        className={`${className} text-gray-500 hover:bg-gray-200 disabled:opacity-40`}><Mic size={20} /></button>
    );
  }
  const clock = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  return (
    <span className="flex items-center gap-1 rounded-full bg-red-50 px-2 py-1 text-xs font-bold text-red-600" role="status" aria-live="polite">
      <span className="h-2 w-2 animate-pulse rounded-full bg-red-500" />{clock}
      <button type="button" onClick={() => stop(true)} title="خلّص التسجيل" aria-label="خلّص التسجيل" className="rounded-full p-1 hover:bg-red-100"><Square size={14} /></button>
      <button type="button" onClick={() => stop(false)} title="الغي التسجيل" aria-label="الغي التسجيل" className="rounded-full p-1 hover:bg-red-100"><X size={14} /></button>
    </span>
  );
}
