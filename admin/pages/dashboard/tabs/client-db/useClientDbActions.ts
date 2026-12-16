import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import { confirmDialog } from '../../../../../shared/ui/confirmDialog';
import { askAndRemoveClient } from '../../../../lib/removeClient';
import type { ClientRow } from './clientDbRules';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

interface Deps {
  notify: NotifyFn;
  onBook?: (id: string, type: 'subscriber' | 'lead') => void;
  /** Reads the page and the numbers again after a write on a row. */
  refreshPage: () => void;
  reloadSubscribers: () => Promise<void>;
  deleteLead: (id: string) => Promise<boolean>;
}

/** What a row of «قاعدة العملاء» can do: be booked, be converted from a site sign-up, be opened, be archived. `regBusy` is the id of the row being written. */
export function useClientDbActions({ notify, onBook, refreshPage, reloadSubscribers, deleteLead }: Deps) {
  const navigate = useNavigate();
  const [regBusy, setRegBusy] = useState<string | null>(null);

  // No branch is named: the server takes the person's lead's branch, else the one their number points to (QA 58). This named ONLINE_EGYPT for
  // everyone, a Saudi client included. Each action also stands while one is running, so a second press makes no second conversion.
  const convertRegistration = async (id: string, to: 'online' | 'lead', name: string) => {
    if (regBusy) return;
    setRegBusy(id);
    try {
      if (to === 'online') await mysqlAdmin.convertRegistrationToOnline(id);
      else await mysqlAdmin.convertRegistrationToLead(id);
      refreshPage();
      notify('success', to === 'online'
        ? `تم تحويل ${name || 'العميل'} لعميل أونلاين`
        : `تم تحويل ${name || 'العميل'} لعميل محتمل`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذّر التحويل');
    } finally { setRegBusy(null); }
  };

  // Taking money from someone who signed up on the site is one action, not two.
  // Converting is also what issues their client code, so this is the moment the
  // code appears — a registration has none because it is not a client yet.
  const convertThenBook = async (row: ClientRow) => {
    if (regBusy) return;
    if (!await confirmDialog({
      title: 'تحويل لعميل أونلاين',
      message: [
        `${row.name || 'هذا المسجَّل'} لسه تسجيل موقع.`,
        'هيتحوّل لعميل أونلاين ويتصدر له كود عميل، وبعدها تسجّل الدفعة.',
      ].join('\n'),
      confirmLabel: 'تحويل',
      tone: 'normal',
    })) return;
    setRegBusy(row.id);
    try {
      const { subscriberId } = await mysqlAdmin.convertRegistrationToOnline(row.id);
      refreshPage();
      await reloadSubscribers();
      notify('success', `تم تحويل ${row.name || 'العميل'} لعميل أونلاين — افتح الدفع الآن`);
      if (onBook && subscriberId) onBook(String(subscriberId), 'subscriber');
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذّر تحويل التسجيل لعميل');
    } finally { setRegBusy(null); }
  };

  // Opening the file of somebody who is still only a sign-up: they have no file
  // yet, so this makes one — the same conversion the booking button does, minus
  // the payment — and lands on it, once the desk has said yes (QA 58: it turned the account into a client with no question).
  const convertThenOpen = async (userId: string, name: string | null) => {
    if (regBusy) return;
    if (!await confirmDialog({
      title: 'فتح ملف عميل',
      message: [
        `${name || 'هذا المسجَّل'} لسه تسجيل موقع ومالوش ملف.`,
        'فتح الملف هيحوّله لعميل أونلاين ويتصدر له كود عميل.',
      ].join('\n'),
      confirmLabel: 'تحويل وفتح الملف',
      tone: 'normal',
    })) return;
    setRegBusy(userId);
    try {
      const { subscriberId } = await mysqlAdmin.convertRegistrationToOnline(userId);
      refreshPage();
      await reloadSubscribers();
      notify('success', `تم تحويل ${name || 'العميل'} لعميل أونلاين`);
      if (subscriberId) navigate(`/client/${subscriberId}`);
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذّر فتح ملف العميل');
    } finally { setRegBusy(null); }
  };

  const bookRow = (c: ClientRow) => {
    // A site registration used to be turned away here with "convert it from the registrations page first",
    // which meant leaving this screen, finding the same person again, and coming back — for a step the button
    // can simply take. Converting is also what issues the client code, which is why a self-registered visitor
    // appeared to have none.
    if (c.type === 'registration') { void convertThenBook(c); return; }
    // The payment window reads the person from the server (Dashboard handleClientDbBook); with no window here, their own page's payments tab opens.
    if (onBook) onBook(c.id, c.type as 'subscriber' | 'lead');
    else navigate(`/client/${c.clientCode || c.id}`, { state: { openTab: 'payments' } });
  };

  const removeClient = async (row: ClientRow) => {
    const label = row.type === 'lead' ? 'العميل المحتمل' : 'العميل';
    // In-app, because window.confirm can be switched off. Chrome offers
    // "prevent this page from creating additional dialogs" after the second
    // one, and from then on confirm() returns false instantly — the click made
    // no request, showed no error and said nothing, which is what
    // "مش بيقبل ابدا" was. The delete itself was never broken.
    // A client with a file asks first which to remove — the whole client or only the payments (9 Dec 2026, the owner) — and answers with the server's own words.
    if (row.type !== 'lead') {
      setRegBusy(row.id);
      try {
        const answer = await askAndRemoveClient({ id: row.id, name: row.name });
        if (answer) { notify(answer.ok ? 'success' : 'error', answer.message); if (answer.ok) refreshPage(); }
      } finally { setRegBusy(null); }
      return;
    }
    if (!await confirmDialog({
      title: `حذف ${label}`,
      message: [
        `${row.name || 'بدون اسم'}`,
        'الحذف أرشفة — البيانات والمدفوعات تفضل محفوظة ويمكن استعادتها من «أرشيف العملاء».',
      ].join('\n'),
    })) return;
    setRegBusy(row.id);
    try {
      const ok = await deleteLead(row.id);
      notify(ok ? 'success' : 'error', ok ? `تمت أرشفة ${row.name || label}` : 'تعذر الحذف');
      if (ok) refreshPage();
    } catch (err) {
      notify('error', err instanceof Error ? err.message : 'تعذر الحذف');
    } finally { setRegBusy(null); }
  };

  return { regBusy, bookRow, convertRegistration, convertThenBook, convertThenOpen, removeClient, openClient: (codeOrId: string) => navigate(`/client/${codeOrId}`) };
}
