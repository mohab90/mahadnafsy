// «استفسر الآن» (23 Nov 2026, the owner): the site's one contact button. The visitor sends his question in the form (POST /api/public/enquiry — a routed ticket the team works), and the same
// panel then turns into the customer assistant (POST /api/customer-assistant/chat), which is handed the token of that enquiry so it knows his name and what he asked.
// A signed-in client goes straight to the assistant: his details are on his account.

export type ChatMessage = { id: string; role: 'user' | 'assistant' | 'note'; content: string };
export type Handoff = { kind: 'lead' | 'ticket' | 'enquiry'; topic?: string };
export type EnquiryForm = { name: string; phone: string; email: string; message: string; department: 'support' | 'sales' | 'hr' };
type Fetch = typeof fetch;

export const ENQUIRY_TOKEN_KEY = 'mahad-enquiry-token';

/** The visitor's first name, for greeting him. */
export const firstName = (name: string): string => name.trim().split(/\s+/)[0] || '';

/** The assistant's opening line: by name when we have one. For a visitor who has just filed his question it says so; the answer follows in the next bubble. */
export function greeting(name: string, { filed }: { filed: boolean }): string {
  const hello = firstName(name) ? `أهلًا يا ${firstName(name)} 👋` : 'أهلًا بيك 👋';
  return filed
    ? `${hello} وصلنا استفسارك وفريق المعهد هيتواصل معاك. لحد ما يرد عليك، أنا مساعد خدمة العملاء وهجاوبك دلوقتي.`
    : `${hello} أنا مساعد خدمة العملاء في معهد الدراسات النفسية. اسألني عن الكورسات والأسعار والمواعيد والحجز والشهادات.`;
}

/** Files the visitor's question. Throws the server's own message when it is refused. */
export async function sendEnquiry(form: EnquiryForm, fetchImpl: Fetch = fetch): Promise<{ token: string; department: string }> {
  const res = await fetchImpl('/api/public/enquiry', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: form.name.trim(), phone: form.phone.trim(), email: form.email.trim(), message: form.message.trim(), department: form.department }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.ok) throw new Error(data.error || 'تعذر إرسال استفسارك حالياً.');
  return { token: String(data.token || ''), department: String(data.department || '') };
}

/** One turn with the assistant: the last eight messages before this one, this one, and the enquiry's token when the visitor has one. */
export async function askAssistant(
  { history, text, enquiryToken, authToken }: { history: ChatMessage[]; text: string; enquiryToken?: string; authToken?: string | null },
  fetchImpl: Fetch = fetch,
): Promise<{ reply: string; handoff: Handoff | null }> {
  const earlier = history.filter(message => message.role !== 'note' && message.id !== 'welcome').slice(-8).map(({ role, content }) => ({ role, content }));
  const res = await fetchImpl('/api/customer-assistant/chat', {
    method: 'POST',
    credentials: 'include',
    headers: { 'Content-Type': 'application/json', ...(authToken ? { Authorization: `Bearer ${authToken}` } : {}) },
    body: JSON.stringify({ messages: [...earlier, { role: 'user', content: text }], ...(enquiryToken ? { enquiryToken } : {}) }),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || 'تعذر الاتصال بالمساعد حاليًا.');
  return { reply: data.reply || 'وصلني سؤالك.', handoff: data.handoff || null };
}
