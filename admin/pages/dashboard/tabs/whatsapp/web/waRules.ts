// «واتسابي»: what the chat list asks the server, what a send is made of, and the rule for a file that waits to go with it. Pure, so each is tested
// (api/tests/whatsappWebRulesPinned.test.js).
import type { Attachment } from './waTypes';
import { ATTACH_MAX_BYTES } from './waTypes';

/** The query of the chat list: the search (trimmed) and the question filter, each only when set. */
export function chatsQuery(search: string, filter: string): string {
  const params = new URLSearchParams();
  if (search.trim()) params.set('q', search.trim());
  if (filter) params.set('filter', filter);
  return params.toString() ? `?${params}` : '';
}

/** A send goes to the open chat, or to the typed number when there is none; with the file, if any, as base64. */
export function sendBody(target: { jid: string } | null, newPhone: string | null, text: string, attachment: Attachment | null) {
  return {
    ...(target ? { jid: target.jid } : { phone: newPhone }), text,
    ...(attachment ? { media: { fileName: attachment.fileName, mimeType: attachment.mimeType, base64: attachment.base64, ...(attachment.voice ? { voice: true } : {}) } } : {}),
  };
}

/** Nothing to send: no text (spaces are nothing) and no file. */
export const nothingToSend = (text: string, attachment: Attachment | null): boolean => !text.trim() && !attachment;

/** A file above 5 MB is refused before it is read. */
export const fileTooBig = (size: number): boolean => size > ATTACH_MAX_BYTES;
