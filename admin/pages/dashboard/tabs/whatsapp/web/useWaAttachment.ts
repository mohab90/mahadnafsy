import { useRef, useState } from 'react';
import type { NotifyFn } from '../../../../../types';
import type { Attachment } from './waTypes';
import { fileTooBig } from './waRules';

/** The file waiting to be sent with the next message: read as base64, refused above 5 MB. */
export function useWaAttachment(notify: NotifyFn) {
  const [attachment, setAttachment] = useState<Attachment | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const pickFile = async (file: File | null) => {
    if (!file) return;
    if (fileTooBig(file.size)) { notify('error', 'الملف أكبر من 5 ميجا'); return; }
    const base64 = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    }).catch(() => '');
    if (!base64) { notify('error', 'تعذّر قراءة الملف'); return; }
    setAttachment({ fileName: file.name, mimeType: file.type || 'application/octet-stream', base64, size: file.size });
  };

  return { attachment, setAttachment, fileInput, pickFile };
}
