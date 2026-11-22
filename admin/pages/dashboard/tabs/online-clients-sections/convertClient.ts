import type React from 'react';
import { cairoDateOnly } from '../../../../../shared/cairoDate';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { SubscriberItem } from '../../../../types';
import { clientCurrency, MARKET_BRANCH, MARKET_LABELS } from '../onlineClientsUtils';
import type { OnlineClientConvertType } from '../OnlineClientConvertModal';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/** What the «تحويل» dialog collected: the chosen type and the answers each type asks for. */
export interface ConvertForm {
  type: OnlineClientConvertType;
  attendedLive: boolean;
  gotCert: boolean;
  pauseReason: string;
  refundReason: string;
  refundAmount: string;
  refundMethod: string;
  refundPaymentId: string;
}

export const BLANK_CONVERT_FORM: ConvertForm = {
  type: '', attendedLive: false, gotCert: false, pauseReason: '', refundReason: '', refundAmount: '', refundMethod: '', refundPaymentId: '',
};

/** The answers saved with the client for the types that ask questions. */
export function convertAnswers(form: ConvertForm): Record<string, unknown> {
  const answers: Record<string, unknown> = {};
  if (form.type === 'finished') { answers.attendedLive = form.attendedLive; answers.gotCert = form.gotCert; }
  if (form.type === 'paused')   { answers.pauseReason  = form.pauseReason; }
  if (form.type === 'refunded') { answers.refundReason = form.refundReason; answers.refundAmount = form.refundAmount; answers.refundMethod = form.refundMethod; }
  if (form.type === 'daqqi')    { answers.transferToDaqqi = true; }
  return answers;
}

/** The success line for the plain status changes (active, finished, paused, a physical branch). */
export const convertStatusLabel = (type: OnlineClientConvertType, branchLabel: string) =>
  (type === 'active' ? 'نشط' : type === 'finished' ? 'منتهي' : type === 'paused' ? 'متوقف' : `فرع ${branchLabel}`);

interface Context {
  row: SubscriberItem;
  form: ConvertForm;
  updateSubscriber: (s: SubscriberItem, only?: string[]) => Promise<boolean>;
  /** The page's rows, changed at once. */
  patchRows: React.Dispatch<React.SetStateAction<SubscriberItem[]>>;
  reloadSubscribers: () => Promise<void>;
  reloadLeads: () => Promise<void>;
  notify: NotifyFn;
  physicalBranch: { key: string; label: string };
  close: () => void;
}

// A stale crm_json property is stripped before a save, to prevent nesting in the DB.
const withoutCrm = (row: SubscriberItem) => { const { crm_json: _dropped, ...clean } = row as SubscriberItem & { crm_json?: unknown }; return clean; };

/** The «تأكيد التحويل» button: saves the client in the state, market, branch or refund the person chose. Throws a message on a failed save. */
export async function convertClient({ row, form, updateSubscriber, patchRows, reloadSubscribers, reloadLeads, notify, physicalBranch, close }: Context): Promise<void> {
  const answers = convertAnswers(form);
  const { type } = form;
  if (type === 'local' || type === 'saudi' || type === 'intl') {
    // Moved by hand: the market sticks whatever they paid in, and
    // the branch follows so currency and pricing agree with it.
    const moved: SubscriberItem = {
      ...withoutCrm(row), market: type, branch: MARKET_BRANCH[type],
      clientStatus: 'active', transferDate: cairoDateOnly(),
    };
    if (!await updateSubscriber(moved, ['market', 'branch', 'clientStatus', 'transferDate'])) throw new Error('فشل حفظ تحويل العميل');
    patchRows(prev => prev.map(s => s.id === moved.id ? moved : s));
    close();
    notify('success', `✅ تم تحويل ${row.name} إلى ${MARKET_LABELS[type]}`);
    return;
  }
  if (type === 'online') {
    const onlineUpdated: SubscriberItem = { ...withoutCrm(row), branch: 'ONLINE_EGYPT' as const, clientStatus: 'active' as const, transferDate: cairoDateOnly() };
    if (!await updateSubscriber(onlineUpdated, ['branch', 'clientStatus', 'transferDate'])) throw new Error('فشل حفظ تحويل العميل');
    patchRows(prev => prev.map(s => s.id === onlineUpdated.id ? onlineUpdated : s));
    close();
    notify('success', `✅ تم تحويل ${row.name} إلى الأونلاين`);
    return;
  }
  if (type === 'leads') {
    await mysqlAdmin.convertSubscriberToLead(row.id);
    await Promise.all([reloadSubscribers(), reloadLeads()]);
    patchRows(prev => prev.filter(s => s.id !== row.id));
    close();
    notify('success', `✅ تم تحويل ${row.name} إلى العملاء المحتملين`);
    return;
  }
  if (type === 'refunded') {
    // A refund request against the payment chosen, for approval in
    // «طلبات الاسترداد»; the client shows as awaiting it meanwhile.
    // A payment, or `course:<item>` for an old booking with no payment recorded.
    const payment = (row.paymentHistory || []).find(p => p.id === form.refundPaymentId);
    const courseItem = form.refundPaymentId.startsWith('course:') ? form.refundPaymentId.slice(7) : '';
    if (!payment && !courseItem) throw new Error('اختار الدفعة أو الكورس اللي هيترد');
    await mysqlAdmin.createRefundByAdmin({
      subscriber_id: row.id, payment_id: payment?.id || null, course_item: courseItem || null,
      amount: Number(form.refundAmount) || payment?.amount || 0, currency: payment?.currency || clientCurrency(row),
      reason: form.refundReason.trim(), refund_method: form.refundMethod,
    });
    const pending: SubscriberItem = { ...withoutCrm(row), clientStatus: 'refund_pending', transferAnswers: answers, transferDate: cairoDateOnly() };
    if (!await updateSubscriber(pending, ['clientStatus', 'transferAnswers', 'transferDate'])) throw new Error('اتفتح طلب الاسترداد، بس حالة العميل متحفظتش');
    patchRows(prev => prev.map(s => s.id === pending.id ? pending : s));
    close();
    notify('success', `✅ اتفتح طلب استرداد لـ ${row.name} — مستني الاعتماد في «طلبات الاسترداد»`);
    return;
  }
  const updated: SubscriberItem = {
    ...withoutCrm(row),
    clientStatus: type === 'daqqi' ? undefined : type,
    transferAnswers: answers,
    transferDate: cairoDateOnly(),
    ...(type === 'daqqi' ? { branch: physicalBranch.key } : {}),
  };
  if (!await updateSubscriber(updated, ['clientStatus', 'transferAnswers', 'transferDate', ...(type === 'daqqi' ? ['branch'] : [])])) throw new Error('فشل حفظ حالة العميل');
  patchRows(prev => prev.map(s => s.id === updated.id ? updated : s));
  close();
  notify('success', `✅ تم تحويل العميل إلى ${convertStatusLabel(type, physicalBranch.label)}`);
}
