import { isCoursePayment } from '../../../lib/agreedPrice';
import React, { useState, useCallback, useEffect } from 'react';
import { cairoDateOnly, cairoWeekStart, cairoDaysAhead } from '../../../../shared/cairoDate';
import { useNavigate } from 'react-router-dom';
import {
 CalendarDays,
 X,
} from 'lucide-react';
import { useSiteData } from '../../../context/SiteDataContext';
import type {
  DaqqiDayOfWeek, DaqqiRound, DaqqiTimeSlot,
  PaymentHistoryEntry, PaymentItemType, CommunicationRecord,
  SubscriberItem,
  Bundle, Course,
} from '../../../types';
import { DaqqiScheduleHeader } from './daqqi/DaqqiScheduleHeader';
import DokkiCertificateRequestsPanel from './DokkiCertificateRequestsPanel';
import { DaqqiOverviewStrip } from './daqqi/DaqqiOverviewStrip';
import { ClientContactDialog } from '../../unified-client/ClientContactLog';
import { housingOutcome } from '../../../lib/daqqiHousing';
import { daqqiRuleMessage } from '../../../context/site-data-hooks/useDaqqiRoundsState';
import { DaqqiRoundEditorModal } from './daqqi/DaqqiRoundEditorModal';
import { blankPaymentDraft, type PaymentDraft } from '../../../components/PaymentModal';
import { createClientWithPayment } from '../../../lib/createClientWithPayment';
import { useDaqqiPaymentState } from './daqqi/useDaqqiPaymentState';
import { useDaqqiViewFilters } from './daqqi/useDaqqiViewFilters';
import {
  DAQQI_DAYS_OF_WEEK,
  DAQQI_TIME_SLOT_COLORS,
  DAQQI_TIME_SLOTS,
} from './daqqi/daqqiScheduleConfig';
import {
  blankDaqqiDraft,
  calcCurrentLecture,
  enrolledLabels,
  daqqiOverview,
  getCurrentWeekKey,
  type DaqqiDraftType,
} from './daqqi/daqqiScheduleUtils';
import { fetchClientsByIds, useClientsByIds } from '../useClientsByIds';
import { useDokkiOverview } from './daqqi/useDokkiClients';
import { adminAuthHeaders } from '../../../lib/adminAuthHeaders';
import { mysqlAdmin } from '../../../lib/mysqlapi';

import { DaqqiNewRoundModal } from './daqqi/DaqqiNewRoundModal';
import { DaqqiAddClientsModal } from './daqqi/DaqqiAddClientsModal';
import { DaqqiRoundRow } from './daqqi/DaqqiRoundRow';
import { confirmDialog } from '../../../../shared/ui/confirmDialog';
import { usePhysicalBranch } from '../../../lib/physicalBranch';
// The same payment screen as everywhere else. A booking taken at the Daqqi
// desk used to open a separate 623-line copy of it.
const PaymentModal = React.lazy(() => import('../../../components/PaymentModal'));
const DaqqiPostponeRoundModal = React.lazy(() => import('./daqqi/DaqqiRoundActionModals').then(module => ({ default: module.DaqqiPostponeRoundModal })));
const DaqqiToskeenRoundModal = React.lazy(() => import('./daqqi/DaqqiRoundActionModals').then(module => ({ default: module.DaqqiToskeenRoundModal })));
const DaqqiTransferRoundModal = React.lazy(() => import('./daqqi/DaqqiRoundActionModals').then(module => ({ default: module.DaqqiTransferRoundModal })));

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
interface Props {
  notify: NotifyFn;
  roundsOverride?: DaqqiRound[];
  hideCreateRound?: boolean;
  requirePaymentApproval?: boolean;  // true for reception_daqqi: payments go to pending
  onRoundUpdate?: (round: DaqqiRound) => boolean | void | Promise<boolean | void>;
  onRoundCreate?: (round: DaqqiRound) => boolean | void | Promise<boolean | void>;
  createRoundRef?: React.MutableRefObject<(() => void) | null>;
  branchFilter?: string;
}
const DaqqiScheduleTab: React.FC<Props> = ({ notify, roundsOverride, hideCreateRound, requirePaymentApproval, onRoundUpdate, onRoundCreate, createRoundRef, branchFilter }) => {
  const navigate = useNavigate();
  const {
    courses, bundles, therapists, staffMembers, updateSubscriber, addSubscriber, recordSubscriberPayment, reloadSubscribers,
    daqqiRounds: ctxRounds, addDaqqiRound: ctxAddDaqqiRound, updateDaqqiRound: ctxUpdateDaqqiRound,
    deleteDaqqiRound, transferDaqqiAttendee, bookDaqqiAttendee, bulkSetDaqqiRounds, content, authUser, isAdmin, currentStaff,
  } = useSiteData();

  // «خلي مسار واحد اللى بيظهر تحت الكورسات … او اقدر اختار»: the one path
  // shown under each course, chosen by the Dokki manager for everyone.
  const physicalBranch = usePhysicalBranch();
  const [coursePaths, setCoursePaths] = useState<Record<string, string>>({});
  // «زر ادوس عليه يظهر الكورسات المنتهي … عشان الكورس المنتهيه استخدامها قليل جدا»
  // (9 Oct 2026): finished rounds are hidden until asked for, unless the status
  // filter names them.
  const [showFinished, setShowFinished] = useState(false);
  const [instituteCertsOpen, setInstituteCertsOpen] = useState(false);
  useEffect(() => {
    mysqlAdmin.adminGet<Record<string, string>>(`/admin/dokki/course-paths?branch=${physicalBranch.key}`)
      .then(paths => setCoursePaths(paths || {}))
      .catch(() => setCoursePaths({}));
  }, [physicalBranch.key]);
  // The reception desk edits a round and houses clients; it does not start or finish one.
  const canChangeStatus = isAdmin || !String(currentStaff?.role || '').toLowerCase().startsWith('reception');
  const canChoosePath = isAdmin || currentStaff?.role === 'daqqi_manager' || currentStaff?.role === 'tagamoa_manager';
  const chooseCoursePath = async (courseId: string, bundleId: string) => {
    try {
      setCoursePaths(await mysqlAdmin.adminPut<Record<string, string>>('/admin/dokki/course-paths', { courseId, bundleId, branch: physicalBranch.key }));
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر حفظ المسار');
    }
  };

  // The rounds of the branch this screen shows (lib/physicalBranch.tsx).
  const sourceDaqqiRounds = React.useMemo(
    () => (roundsOverride ?? ctxRounds).filter(round => (round.branch || 'DAQQI') === physicalBranch.key),
    [roundsOverride, ctxRounds, physicalBranch.key],
  );
  const [attendanceCounts, setAttendanceCounts] = useState<Record<string, number>>({});
  const daqqiRounds = React.useMemo(
    () => sourceDaqqiRounds.map(round => ({
      ...round,
      attendees: round.attendees.map(attendee => {
        const count = attendanceCounts[`${round.id}:${attendee.subscriberId}`];
        return count === undefined ? attendee : { ...attendee, attendedLectures: count };
      }),
    })),
    [sourceDaqqiRounds, attendanceCounts],
  );
  const doUpdateRound = async (round: DaqqiRound) =>
    onRoundUpdate ? (await onRoundUpdate(round)) !== false : ctxUpdateDaqqiRound(round);
  // A new round belongs to the branch it was made at.
  const doAddRound = async (round: DaqqiRound) => {
    const atBranch = { ...round, branch: physicalBranch.key };
    return onRoundCreate ? (await onRoundCreate(atBranch)) !== false : ctxAddDaqqiRound(atBranch);
  };

  const [daqqiDraft, setDaqqiDraft] = useState<DaqqiDraftType>(blankDaqqiDraft());
  const [daqqiStep, setDaqqiStep] = useState<'form' | 'attendees'>('form');
  const [daqqiPendingRound, setDaqqiPendingRound] = useState<DaqqiRound | null>(null);
  const [daqqiSelectedAttendees, setDaqqiSelectedAttendees] = useState<Set<string>>(new Set());
  const [daqqiExpandedId, setDaqqiExpandedId] = useState<string>('');
  const [daqqiFormOpen, setDaqqiFormOpen] = useState(false);
  // Expose create-round trigger to parent via ref
  React.useEffect(() => {
    if (createRoundRef) {
      createRoundRef.current = () => { setDaqqiFormOpen(true); setDaqqiStep('form'); setDaqqiDraft(blankDaqqiDraft()); setDaqqiPendingRound(null); };
    }
    return () => { if (createRoundRef) createRoundRef.current = null; };
  });
  const [daqqiShowAllClients, setDaqqiShowAllClients] = useState(false);
  const [daqqiAddClientsRoundId, setDaqqiAddClientsRoundId] = useState<string>('');
  const [daqqiAddClientsSel, setDaqqiAddClientsSel] = useState<Set<string>>(new Set());
  const [daqqiAddClientsCourseSel, setDaqqiAddClientsCourseSel] = useState<Record<string, string>>({});
  const [daqqiEditRoundId, setDaqqiEditRoundId] = useState<string>('');
  const [daqqiEditDraft, setDaqqiEditDraft] = useState<DaqqiDraftType>(blankDaqqiDraft());
  const {
    daqqiView,
    setDaqqiView,
    daqqiFilterCourse,
    setDaqqiFilterCourse,
    daqqiFilterInstructor,
    setDaqqiFilterInstructor,
    daqqiFilterDay,
    setDaqqiFilterDay,
    daqqiFilterTimeSlot,
    setDaqqiFilterTimeSlot,
    daqqiFilterStatus,
    setDaqqiFilterStatus,
    daqqiFilterReception,
    setDaqqiFilterReception,
    hasDaqqiFilters,
    clearDaqqiFilters,
  } = useDaqqiViewFilters();
  const {
    daqqiPayModal,
    setDaqqiPayModal,
    daqqiPayDraft,
    setDaqqiPayDraft,
    resetDaqqiPayDraft,
  } = useDaqqiPaymentState();
  const [daqqiTransferModal, setDaqqiTransferModal] = useState<{ subscriberId: string; fromRoundId: string } | null>(null);
  const [daqqiPostponeModal, setDaqqiPostponeModal] = useState<{ roundId: string; newDate: string } | null>(null);
  const [daqqiToskeenSubId, setDaqqiToskeenSubId] = useState<string | null>(null);
  const [daqqiCommModal, setDaqqiCommModal] = useState<{ subscriberId: string; subscriberName: string; phone: string; type: 'call' | 'whatsapp' } | null>(null);
  // Contacts logged from here since the list loaded, by client: the «التواصل» column
  // answers at once, before the client list is read again.
  const [localComms, setLocalComms] = useState<Record<string, CommunicationRecord[]>>({});
  const [daqqiAddClientModal, setDaqqiAddClientModal] = useState(false);
  const [newClientDraft, setNewClientDraft] = useState<PaymentDraft>(blankPaymentDraft({ branch: physicalBranch.key }));

  // The clients this screen shows are looked up when they are on it — an open round's attendees, the client a payment,
  // a seating or a transfer is for — and chosen by the server for the two pickers (api/lib/dokkiClients.js). The
  // branch's whole client list is not in the browser.
  const lookedUp = useClientsByIds([
    ...(daqqiRounds.find(round => round.id === daqqiExpandedId)?.attendees.map(attendee => attendee.subscriberId) ?? []),
    ...(daqqiPayModal ? [daqqiPayModal.subscriberId] : []),
    ...(daqqiToskeenSubId ? [daqqiToskeenSubId] : []),
    ...(daqqiTransferModal ? [daqqiTransferModal.subscriberId] : []),
  ]);

  // physical_classrooms is where rooms live. GET /api/admin/dokki/classrooms
  // is behind manage_daqqi, which is this screen's own gate.
  const [daqqiRooms, setDaqqiRooms] = useState<{ name: string; capacity: number }[]>([]);
  const reloadRooms = useCallback(async () => {
    try {
      const rows = await mysqlAdmin.adminGet<{ name?: string; capacity?: number }[]>('/admin/dokki/classrooms');
      setDaqqiRooms((Array.isArray(rows) ? rows : [])
        .map(row => ({ name: String(row.name || ''), capacity: Number(row.capacity) || 0 }))
        .filter(room => room.name));
    } catch {
      // A room list that cannot be fetched is an empty dropdown, not a broken
      // screen — the rest of the schedule works without it.
      setDaqqiRooms([]);
    }
  }, []);
  useEffect(() => { void reloadRooms(); }, [reloadRooms]);

  // Creating a room needs a control on the round dialog, which is a separate
  // change: physical_classrooms is empty on production and POST
  // /api/admin/dokki/classrooms has a wrapper that no screen calls, so rooms
  // still cannot be added from the UI. Reading the right source first means the
  // list will fill the moment they can be.

  const instructorOptions = therapists;
  const receptionOptions = staffMembers.filter(s =>
    // The branch's own desk: Dokki's reception, or Tagamoa's.
    s.role === (physicalBranch.key === 'TAGAMOA' ? 'reception_tagamoa' : 'reception_daqqi') && s.status === 'active'
  );
  const daysOfWeek = DAQQI_DAYS_OF_WEEK;
  const timeSlotsList = DAQQI_TIME_SLOTS;
  const timeSlotColors = DAQQI_TIME_SLOT_COLORS;

  // The branch in numbers, above the schedule. (A list of «سكّن N» per round sat
  // here for a day: the same people counted once for every round of their
  // course, sixteen lines of it — one figure says it.)
  // The two figures that count clients come from the server; the rest is the rounds'.
  const seats = useDokkiOverview(physicalBranch.key, daqqiRounds.map(round => `${round.id}:${round.status}:${round.attendees.length}`).join('|'));
  const overview = daqqiOverview({
    rounds: daqqiRounds, weekKey: getCurrentWeekKey(),
    priceOf: courseId => courses.find(course => course.id === courseId)?.price?.EGP ?? 0,
  });

  const handleInitCreateRound = () => {
    if (!daqqiDraft.courseId || !daqqiDraft.instructorId || !daqqiDraft.receptionId || !daqqiDraft.startDate) {
      notify('error', 'الرجاء تعبئة جميع الحقول المطلوبة.');
      return;
    }
    const instructor = therapists.find(t => t.id === daqqiDraft.instructorId);
    const reception = staffMembers.find(s => s.id === daqqiDraft.receptionId);
    const room = daqqiRooms.find(r => r.name === daqqiDraft.roomId);
    const newRound: DaqqiRound = {
      id: `daqqi-${Date.now()}`, code: '', // Server assigns code from DB to avoid UNIQUE KEY conflict
      courseId: daqqiDraft.courseId, instructorId: daqqiDraft.instructorId,
      instructorName: instructor?.name || '', receptionId: daqqiDraft.receptionId,
      receptionName: reception?.name || '', dayOfWeek: daqqiDraft.dayOfWeek,
      startDate: daqqiDraft.startDate, timeSlot: daqqiDraft.timeSlot,
      room: daqqiDraft.roomId.trim() || undefined,
      roomId: daqqiDraft.roomId.trim() || undefined, roomName: room?.name || daqqiDraft.roomId.trim() || undefined,
      status: 'new', attendees: [],
      createdAt: new Date().toISOString(),
    };
    setDaqqiPendingRound(newRound);
    setDaqqiSelectedAttendees(new Set());
    setDaqqiShowAllClients(false);
    setDaqqiStep('attendees');
  };

  const handleSaveNewRound = async () => {
    if (!daqqiPendingRound) return;
    let selSubs: SubscriberItem[];
    try {
      selSubs = await fetchClientsByIds([...daqqiSelectedAttendees]);
    } catch {
      notify('error', 'تعذر تحميل العملاء المختارين.');
      return;
    }
    const attendees = selSubs.map(s => {
      // A refunded payment keeps its row and its positive amount, and a pending
      // one is a receipt nobody has approved yet. Counting either as collected
      // told reception «متبقي 0» for a client who has paid nothing. Same
      // predicate as useOverviewDerived, ClientDbTab and FinancialTab.
      const paid = (s.paymentHistory || []).reduce((sum, p) => (
        p.currency === 'EGP' && (!p.status || p.status === 'paid') && isCoursePayment(p) ? sum + Number(p.amount) : sum
      ), 0);
      return { subscriberId: s.id, name: s.name, phone: s.phone, bookedAt: s.createdAt, amountPaid: paid };
    });
    const round = { ...daqqiPendingRound, attendees };
    try {
      if (!await doAddRound(round)) throw new Error('Server rejected round');
      setDaqqiFormOpen(false); setDaqqiStep('form'); setDaqqiPendingRound(null);
      setDaqqiSelectedAttendees(new Set()); setDaqqiDraft(blankDaqqiDraft());
      notify('success', 'تم إنشاء الروند بنجاح.');
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      notify('error', `فشل حفظ الروند: ${msg}`);
    }
  };

  const handleAddClientsToRound = async () => {
    const round = daqqiRounds.find(r => r.id === daqqiAddClientsRoundId);
    if (!round) return;
    // The same list the dialog offers: filtered on the branch id alone, a client
    // whose branch is spelt another way was ticked and silently left out.
    const alreadyIn = new Set(round.attendees.map(attendee => attendee.subscriberId));
    let newSubs: SubscriberItem[];
    try {
      newSubs = await fetchClientsByIds([...daqqiAddClientsSel].filter(id => !alreadyIn.has(id)));
    } catch {
      notify('error', 'تعذر تحميل العملاء المختارين.');
      return;
    }
    if (!newSubs.length) { notify('info', 'اختار عميل واحد على الأقل مش موجود في الروند.'); return; }
    const newAttendees = [
      ...round.attendees,
      ...newSubs.map(s => {
        const chosenCourseId = daqqiAddClientsCourseSel[s.id] || round.courseId;
        const paid = (s.paymentHistory || [])
          .filter(p => p.currency === 'EGP' && (!p.status || p.status === 'paid') && isCoursePayment(p) && (!p.courseId || p.courseId === chosenCourseId))
          .reduce((sum, p) => sum + Number(p.amount), 0);
        return { subscriberId: s.id, name: s.name, phone: s.phone, bookedAt: s.createdAt || cairoDateOnly(), amountPaid: paid };
      }),
    ];
    if (!await doUpdateRound({ ...round, attendees: newAttendees })) {
      notify('error', 'تعذر إضافة العملاء إلى الروند.');
      return;
    }
    notify('success', `اتسكّن ${newSubs.length.toLocaleString('ar-EG-u-nu-latn')} عميل في روند ${round.code || ''}.`);
    setDaqqiAddClientsRoundId('');
    setDaqqiAddClientsSel(new Set());
    setDaqqiAddClientsCourseSel({});
  };

  const handleSaveEditRound = async () => {
    const round = daqqiRounds.find(r => r.id === daqqiEditRoundId);
    if (!round) return;
    const instructor = therapists.find(t => t.id === daqqiEditDraft.instructorId);
    const reception = staffMembers.find(s => s.id === daqqiEditDraft.receptionId);
    const room = daqqiRooms.find(r => r.name === daqqiEditDraft.roomId);
    const saved = await doUpdateRound({
      ...round,
      courseId: daqqiEditDraft.courseId,
      instructorId: daqqiEditDraft.instructorId,
      instructorName: instructor?.name || '',
      receptionId: daqqiEditDraft.receptionId,
      receptionName: reception?.name || '',
      dayOfWeek: daqqiEditDraft.dayOfWeek,
      startDate: daqqiEditDraft.startDate,
      timeSlot: daqqiEditDraft.timeSlot,
      // Empty string, not undefined, so clearing the hall actually clears it —
      // the API reads '' as "no room", while a dropped key would leave the old
      // one in place and the round would keep holding a hall nobody chose.
      room: daqqiEditDraft.roomId.trim(),
      roomId: daqqiEditDraft.roomId.trim() || undefined,
      roomName: room?.name || daqqiEditDraft.roomId.trim() || undefined,
    });
    if (saved) {
      setDaqqiEditRoundId('');
      notify('success', 'تم تحديث الروند بنجاح.');
    } else {
      notify('error', 'تعذر تحديث الروند.');
    }
  };

  // One row, through its own route. This used to send the whole round back
  // with the client filtered out, which put a roster change through the
  // round's own validation — so a round saved before start_date was required
  // refused to let anyone be removed from it.
  const handleRemoveAttendeeFromRound = async (roundId: string, subscriberId: string) => {
    const round = daqqiRounds.find(r => r.id === roundId);
    const attendee = round?.attendees.find(a => a.subscriberId === subscriberId);
    // The last button in the row, one tap from «نقل»: asked before it is done.
    if (!await confirmDialog(`مسح ${attendee?.name || 'العميل'} من روند ${round?.code || ''}؟ بيفضل في «عملاء ${physicalBranch.label}» ودفعاته زي ما هي.`)) return;
    try {
      await mysqlAdmin.removeDaqqiAttendee(roundId, subscriberId);
      bulkSetDaqqiRounds(daqqiRounds.map(r => (r.id === roundId
        ? { ...r, attendees: r.attendees.filter(a => a.subscriberId !== subscriberId) }
        : r)));
    } catch (err) {
      notify('error', daqqiRuleMessage(err instanceof Error ? err.message : '') || 'تعذر حذف العميل من الروند.');
    }
  };

  const refreshRounds = async () => {
    try {
      bulkSetDaqqiRounds(await mysqlAdmin.listAllDaqqiRounds() as unknown as DaqqiRound[]);
    } catch { /* the list on screen stays; the next poll catches up */ }
  };

  const handleDaqqiPay = async (submitted: PaymentDraft, shouldPrint = false) => {
    if (!daqqiPayModal) return;
    const daqqiPayDraft = submitted;
    const amount = Number(daqqiPayDraft.amount);
    if (!amount || amount <= 0) return;
    const courses_ref = (window as Window & { __courses?: Course[] }).__courses || [];
    const bundles_ref = (window as Window & { __bundles?: Bundle[] }).__bundles || [];
    const _sysPx = (() => {
      const cid = daqqiPayDraft.courseId;
      if (!cid) return 0;
      if (cid.startsWith('bundle:')) {
        const b = bundles_ref.find((bx: any) => bx.id === cid.replace('bundle:', ''));
        return (b?.price as unknown as Record<string,number>)?.[daqqiPayDraft.currency] || (b?.price as unknown as Record<string,number>)?.EGP || 0;
      }
      const c = courses_ref.find((cx: any) => cx.id === cid);
      return (c?.price as unknown as Record<string,number>)?.[daqqiPayDraft.currency] || (c?.price as unknown as Record<string,number>)?.EGP || 0;
    })();
    const _customExp = Number(daqqiPayDraft.customExpected) || 0;
    const _discPct = Number(daqqiPayDraft.discountPct) || 0;
    // A price is sent only when the desk set one on purpose (a final price or a discount), flagged as such: otherwise the server prices the item by the
    // one rule — the client's own price, else their booking's, else the catalogue — and a catalogue figure sent from here was refused (409) for a client
    // whose price had been changed on their page.
    const _courseExpected = _customExp > 0 ? _customExp : (_discPct > 0 && _sysPx > 0 ? Math.round(_sysPx * (1 - _discPct / 100)) : 0);
    const _discNote = _discPct > 0 ? `خصم ${_discPct}%` : (_customExp > 0 && _sysPx > 0 ? `سعر نهائي: ${_customExp}` : '');
    const entries: PaymentHistoryEntry[] = [
      {
        id: `dq-pay-${Date.now()}`,
        amount,
        ...(_courseExpected > 0 ? { courseExpected: _courseExpected, customPrice: true } : {}),
        currency: daqqiPayDraft.currency,
        paymentType: daqqiPayDraft.paymentType,
        isInstallment: daqqiPayDraft.bookingType === 'installment',
        courseId: daqqiPayDraft.courseId || undefined,
        note: [daqqiPayDraft.note, _discNote].filter(Boolean).join(' | ') || undefined,
        // The typed «رقم العملية» is the payment's transaction number (unique), not note text: in the note it
        // never appeared as a transaction number anywhere. Only this main payment carries it.
        transactionId: daqqiPayDraft.transactionId || undefined,
        paymentMethod: daqqiPayDraft.paymentMethod || undefined,
        fromAccountNumber: daqqiPayDraft.fromAccountNumber || undefined,
        senderName: daqqiPayDraft.senderName || undefined,
        source: 'daqqi' as const,
        // Taken at the Dokki desk, so it is the Dokki branch's money — the vault, the branch
        // P&L and the owner's daily report read this column, and a client filed under another
        // branch carried their own onto a payment this desk took.
        branch: physicalBranch.key,
        at: daqqiPayDraft.date,
        status: 'paid',
      } as PaymentHistoryEntry,
      ...(daqqiPayDraft.extraItems || []).filter(i => i.amount && Number(i.amount) > 0).map((i, ix) => ({
        id: `dq-pay-${Date.now()}-x${ix}`,
        amount: Number(i.amount),
        currency: daqqiPayDraft.currency,
        paymentType: i.type,
        isInstallment: false,
        note: [i.label, daqqiPayDraft.note].filter(Boolean).join(' | ') || undefined,
        paymentMethod: daqqiPayDraft.paymentMethod || undefined,
        source: 'daqqi' as const,
        branch: physicalBranch.key,
        at: daqqiPayDraft.date,
        status: 'paid' as 'paid',
      } as PaymentHistoryEntry)),
    ];
    // The server decides what is confirmed as it is typed: only cash into the Dokki box (14 Nov 2026). The message follows its answer, not the account's role.
    let waitingForReview = false;
    try {
      for (const entry of entries) {
        const saved = await recordSubscriberPayment(
          daqqiPayModal.subscriberId,
          entry as unknown as Record<string, unknown>,
        );
        if (saved?.approvalRequired) waitingForReview = true;
      }
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تسجيل الدفعة.');
      return;
    }
    // The roster's paid, pending and prior money are worked out on the server from the
    // payments themselves, so the rounds are read back — which also shows a payment
    // waiting for approval as such. This added the amount in the browser and saved the
    // whole round to do it, and showed nothing at all for a payment that was pending.
    await refreshRounds();
    // No receipt built here and no closing here. PaymentModal builds the
    // same receipt from the same draft — including prevPaid, remaining and
    // the expected total — and calls onClose once it is dismissed. Closing
    // from this handler unmounted the modal before the receipt could show.
    notify(waitingForReview ? 'info' : 'success',
      waitingForReview ? 'تم إرسال الدفعة للمراجعة ✓ — بانتظار تأكيد المحاسب أو خدمة العملاء' : 'تم تسجيل الدفعة واتأكدت على طول.'
    );
  };

  const handleDaqqiPostponeStartDate = async () => {
    if (!daqqiPostponeModal?.newDate) return;
    const round = daqqiRounds.find(r => r.id === daqqiPostponeModal.roundId);
    if (!round) return;
    if (!await doUpdateRound({ ...round, startDate: daqqiPostponeModal.newDate })) {
      notify('error', 'تعذر تعديل تاريخ بداية الروند.');
      return;
    }
    setDaqqiPostponeModal(null);
    notify('success', 'تم تعديل تاريخ بداية الروند.');
  };

  const handleDaqqiToskeen = async (daqqiToskeenTargetRoundId: string) => {
    if (!daqqiToskeenSubId || !daqqiToskeenTargetRoundId) { notify('error', 'اختر العميل والروند أولاً.'); return; }
    const sub = lookedUp.find(s => s.id === daqqiToskeenSubId);
    const round = daqqiRounds.find(r => r.id === daqqiToskeenTargetRoundId);
    if (!sub || !round) { notify('error', 'تعذر العثور على العميل أو الروند.'); return; }
    // Previously a silent no-op — clicking "تسكين" on someone already in the round did
    // nothing with zero feedback, which read as the button being broken.
    if (round.attendees.find(a => a.subscriberId === daqqiToskeenSubId)) {
      notify('info', `${sub.name} مُسكَّن بالفعل في روند ${round.code}.`);
      return;
    }
    // A subscriber already housed in a DIFFERENT active/new round for this same course
    // getting silently double-booked into a second one was the other half of "تسكين
    // بيعمل مشاكل" — warn instead of allowing a silent double-placement.
    if (round.status === 'finished' && !await confirmDialog(`روند ${round.code} منتهي. تسكين ${sub.name} فيه؟`)) return;
    const otherRound = daqqiRounds.find(r =>
      r.id !== round.id && r.courseId === round.courseId && r.status !== 'finished' &&
      r.attendees.some(a => a.subscriberId === daqqiToskeenSubId)
    );
    if (otherRound && !await confirmDialog(`${sub.name} مُسكَّن بالفعل في روند ${otherRound.code} لنفس الكورس. تسكينه في روند إضافي (${round.code})؟`)) {
      return;
    }
    // One row written on the server, then the rounds read back — the whole round is
    // not posted from what this screen last loaded, which could delete a client
    // another desk had just seated.
    if (!await bookDaqqiAttendee(sub.id, round.id)) {
      notify('error', 'تعذر تسكين العميل في الروند.');
      return;
    }
    setDaqqiToskeenSubId(null);
    notify('success', 'تم تسكين العميل في الروند بنجاح.');
  };

  const handleDaqqiTransfer = async (daqqiTransferTargetId: string) => {
    if (!daqqiTransferModal || !daqqiTransferTargetId) return;
    const fromRound = daqqiRounds.find(r => r.id === daqqiTransferModal.fromRoundId);
    const toRound = daqqiRounds.find(r => r.id === daqqiTransferTargetId);
    if (!fromRound || !toRound) return;
    if (!fromRound.attendees.some(a => a.subscriberId === daqqiTransferModal.subscriberId)) return;
    if (!await transferDaqqiAttendee(
      daqqiTransferModal.subscriberId,
      daqqiTransferModal.fromRoundId,
      daqqiTransferTargetId,
    )) {
      notify('error', 'تعذر نقل العميل؛ لم يتم تغيير أي روند.');
      return;
    }
    setDaqqiTransferModal(null);
    notify('success', 'تم نقل العميل بنجاح.');
  };

  const handleDaqqiMarkAttendance = async (roundId: string, subscriberId: string) => {
    const round = daqqiRounds.find(r => r.id === roundId);
    if (!round) return;
    try {
      const response = await fetch(`/api/admin/daqqi-rounds/${encodeURIComponent(roundId)}/attendance`, {
        method: 'POST',
        credentials: 'include',
        headers: adminAuthHeaders(true),
        body: JSON.stringify({ subscriberId }),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'تعذر تسجيل الحضور.');
      setAttendanceCounts(previous => ({
        ...previous,
        [`${roundId}:${subscriberId}`]: Number(result.attendedLectures),
      }));
      notify('success', 'تم تسجيل الحضور وحفظه في سجل الجلسة.');
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر تسجيل الحضور.');
    }
  };

  // A tap on the wrong person used to be permanent. Takes back the mark for the
  // lecture the round is on now (the one the button marks).
  const handleDaqqiUnmarkAttendance = async (roundId: string, subscriberId: string) => {
    const round = daqqiRounds.find(r => r.id === roundId);
    if (!round) return;
    // The lecture the button marked: the round's dates', as the server counts it.
    const session = Math.max(1, calcCurrentLecture(round.startDate, round.postponedWeeks) || 1);
    if (!await confirmDialog(`إلغاء تسجيل حضور المحاضرة ${session} لهذا العميل؟`)) return;
    try {
      const response = await fetch(`/api/admin/daqqi-rounds/${encodeURIComponent(roundId)}/attendance/${encodeURIComponent(subscriberId)}/${session}`, {
        method: 'DELETE',
        credentials: 'include',
        headers: adminAuthHeaders(true),
      });
      const result = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(result.error || 'تعذر إلغاء تسجيل الحضور.');
      setAttendanceCounts(previous => ({
        ...previous,
        [`${roundId}:${subscriberId}`]: Math.max(0, (previous[`${roundId}:${subscriberId}`] ?? (round.attendees.find(a => a.subscriberId === subscriberId)?.attendedLectures || 0)) - 1),
      }));
      notify('success', 'تم إلغاء تسجيل الحضور.');
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'تعذر إلغاء تسجيل الحضور.');
    }
  };

  // «اشتغلت تمام — مشتغلش نعمل تأجيل»: this week's lecture, confirmed either
  // way. A week confirmed as run leaves the postponed list, and the other way.
  const handleDaqqiMarkWeek = async (roundId: string, held: boolean) => {
    const round = daqqiRounds.find(r => r.id === roundId);
    if (!round) return;
    const thisWeek = getCurrentWeekKey();
    const postponed = (round.postponedWeeks || []).filter(week => week !== thisWeek);
    const heldWeeks = (round.heldWeeks || []).filter(week => week !== thisWeek);
    const next = held
      ? { ...round, postponedWeeks: postponed, heldWeeks: [...heldWeeks, thisWeek] }
      : { ...round, postponedWeeks: [...postponed, thisWeek], heldWeeks };
    if (!await doUpdateRound(next)) notify('error', 'تعذر تسجيل محاضرة الأسبوع.');
    else notify('success', held ? 'اتسجل إن المحاضرة اشتغلت في ميعادها.' : 'اتسجل تأجيل محاضرة الأسبوع ده.');
  };

  // Was: build a paymentHistory array in the browser and hand it to
  // saveSubscriber. That wrote the money onto the subscriber record and
  // nowhere else — no payments row, no journal line, no approval step — so
  // cash taken at this desk never reached the books. It goes through the same
  // endpoint as every other booking now.
  //
  // PaymentModal owns closing and the receipt, so neither happens here.
  const handleDaqqiAddNewClient = async (draft: PaymentDraft) => {
    const result = await createClientWithPayment(draft, { branch: draft.branch || physicalBranch.key, source: 'reception' });
    await reloadSubscribers();
    // Seated with the booking when a round was picked: read the rosters back.
    const housing = housingOutcome([result]);
    if (housing.changed) await refreshRounds();
    notify(
      result.approvalRequired || housing.warning ? 'info' : 'success',
      (result.approvalRequired
        ? 'تم إضافة العميل وإرسال الدفعة للمراجعة ✓ — بانتظار موافقة المدير'
        : result.paid ? 'تم إضافة العميل وتسجيل الدفعة بنجاح.' : 'تم إضافة العميل بنجاح.') + housing.text,
    );
  };

  // ── Render ─────────────────────────────────────────────────────────────────
  return (
    <article className="bg-white border border-gray-200 rounded-2xl p-5 shadow-sm flex flex-col gap-5">
      {/* The server sends the newest 500 rounds (api/routes/daqqi-rounds.js); when that many are here, older ones exist and are not on this screen. */}
      {ctxRounds.length >= 500 && (
        <div role="alert" className="rounded-xl border border-amber-300 bg-amber-50 px-4 py-3 text-sm text-amber-900">
          الجدول بيعرض أحدث 500 روند بس — فيه رواندات أقدم مش ظاهرة هنا.
        </div>
      )}
      {/* Header */}
      <DaqqiScheduleHeader
        view={daqqiView}
        setView={setDaqqiView}
        hideCreateRound={hideCreateRound}
        onCreateRound={() => {
          setDaqqiFormOpen(true);
          setDaqqiStep('form');
          setDaqqiDraft(blankDaqqiDraft());
          setDaqqiPendingRound(null);
        }}
        onAddClient={() => {
          setDaqqiAddClientModal(true);
        }}
      />


      {/* «شهادات المعهد للدقي» (15 Nov 2026): the branch requests the institute certificates of a round's clients (api/routes/dokkiCertificateRequests.js). */}
      <div>
        <button type="button" onClick={() => setInstituteCertsOpen(open => !open)} className="rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-xs font-bold text-amber-800">
          {instituteCertsOpen ? 'إخفاء شهادات المعهد' : 'شهادات المعهد — طلب شهادات لعملاء روند'}
        </button>
        {instituteCertsOpen && (
          <div className="mt-3">
            <DokkiCertificateRequestsPanel notify={notify} mode="branch" rounds={daqqiRounds.map(round => ({ id: round.id, code: round.code, courseTitle: courses.find(course => course.id === round.courseId)?.titleAr || courses.find(course => course.id === round.courseId)?.title }))} />
          </div>
        )}
      </div>

      <DaqqiOverviewStrip overview={overview} clients={seats?.clients ?? null} waiting={seats?.waiting ?? null} />

      {/* The clients table that sat here was removed by request — this page is
          the schedule. Adding a client moved to the header. */}
      {/* Empty or main view */}
      {daqqiRounds.length === 0 ? (
        <div className="border border-dashed border-gray-300 rounded-xl p-12 text-center text-gray-400">
          <CalendarDays size={32} className="mx-auto mb-2 opacity-30" />
          <p>لا توجد رواندات بعد. ابدأ بإنشاء روند جديدة.</p>
        </div>
      ) : daqqiView === 'table' ? (
        <>
          {/* Filters */}
          <div className="flex flex-wrap gap-2 bg-gray-50 border border-gray-200 rounded-xl px-3 py-2.5">
            <select value={daqqiFilterCourse} onChange={e => setDaqqiFilterCourse(e.target.value)} className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs min-w-[130px]">
              <option value="">كل الكورسات</option>
              {courses.map(c => <option key={c.id} value={c.id}>{c.titleAr || c.title}</option>)}
            </select>
            <select value={daqqiFilterInstructor} onChange={e => setDaqqiFilterInstructor(e.target.value)} className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs min-w-[130px]">
              <option value="">كل الدكاترة</option>
              {instructorOptions.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
            </select>
            <select value={daqqiFilterDay} onChange={e => setDaqqiFilterDay(e.target.value)} className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs min-w-[110px]">
              <option value="">كل الأيام</option>
              {daysOfWeek.map(d => <option key={d} value={d}>{d}</option>)}
            </select>
            <select value={daqqiFilterTimeSlot} onChange={e => setDaqqiFilterTimeSlot(e.target.value)} className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs min-w-[110px]">
              <option value="">كل المواعيد</option>
              <option value="صباحاً">صباحاً</option>
              <option value="ظهراً">ظهراً</option>
              <option value="مساءً">مساءً</option>
            </select>
            <select value={daqqiFilterStatus} onChange={e => setDaqqiFilterStatus(e.target.value)} className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs min-w-[100px]">
              <option value="">كل الحالات</option>
              <option value="new">جديد</option>
              <option value="active">شغال</option>
              <option value="finished">منتهي</option>
            </select>
            <select value={daqqiFilterReception} onChange={e => setDaqqiFilterReception(e.target.value)} className="border border-gray-200 rounded-lg px-2 py-1.5 text-xs min-w-[130px]">
              <option value="">كل الريسبشن</option>
              {receptionOptions.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <button type="button" onClick={() => setShowFinished(value => !value)} aria-pressed={showFinished}
              className={`px-2 py-1.5 rounded-lg border text-xs font-bold ${showFinished ? 'border-gray-400 bg-gray-700 text-white' : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'}`}>
              {showFinished ? 'إخفاء المنتهية' : `إظهار المنتهية (${daqqiRounds.filter(round => round.status === 'finished').length})`}
            </button>
            {hasDaqqiFilters && (
              <button onClick={clearDaqqiFilters} className="px-2 py-1.5 rounded-lg border border-red-200 bg-red-50 text-red-600 hover:bg-red-100 text-xs font-bold flex items-center gap-1">
                <X size={11} />مسح الفلاتر
              </button>
            )}
          </div>
          {/* «خلي تصميم الجدول علي اد الصفحه ميبقاش في سكرول يمين وشمال»:
              ten columns at fixed shares of the page in place of thirteen
              spread over 1,050px — day, slot, date and hall share a cell, as
              do the lecturer and the reception. «المحصّل» and «المتبقي» stay
              apart, as asked on 30 Sep. Only a screen under 1,280px, too narrow for eleven, still scrolls. */}
          <div className="overflow-x-auto rounded-xl border border-gray-200 xl:overflow-x-visible">
            <table className="w-full table-fixed text-sm min-w-[1100px] xl:min-w-0" data-table-id="daqqi-schedule">
              <colgroup>
                {/* The course is the wide column; the actions are small icons, so theirs is narrow (16 Nov 2026, the owner). */}
                <col className="w-[4%]" /><col className="w-[22%]" /><col className="w-[9%]" /><col className="w-[5%]" /><col className="w-[10%]" /><col className="w-[8%]" />
                <col className="w-[6%]" /><col className="w-[9%]" /><col className="w-[7%]" /><col className="w-[8%]" /><col className="w-[12%]" />
              </colgroup>
              <thead>
                <tr className="bg-gray-50 text-gray-700 text-xs">
                  <th className="text-right px-2 py-2.5 border-b border-gray-200 font-semibold">الكود</th>
                  <th className="text-right px-2 py-2.5 border-b border-gray-200 font-semibold">الكورس</th>
                  <th className="text-right px-2 py-2.5 border-b border-gray-200 font-semibold">الميعاد</th>
                  <th className="text-right px-1 py-2.5 border-b border-gray-200 font-semibold">القاعة</th>
                  <th className="text-right px-2 py-2.5 border-b border-gray-200 font-semibold">المحاضر والريسبشن</th>
                  <th className="text-right px-2 py-2.5 border-b border-gray-200 font-semibold">الحالة</th>
                  <th className="text-center px-1 py-2.5 border-b border-gray-200 font-semibold whitespace-nowrap">المحاضرة</th>
                  <th className="text-right px-2 py-2.5 border-b border-gray-200 font-semibold whitespace-nowrap">المحصّل</th>
                  <th className="text-right px-2 py-2.5 border-b border-gray-200 font-semibold whitespace-nowrap">المتبقي</th>
                  <th className="text-right px-1 py-2.5 border-b border-gray-200 font-semibold whitespace-nowrap" title="المسجلين على الدبلومة، وتحتهم الفعلي: اللي حضروا المحاضرة الحالية">المسجلين</th>
                  <th className="text-right px-2 py-2.5 border-b border-gray-200 font-semibold">إجراءات</th>
                </tr>
              </thead>
              <tbody>
                {[...daqqiRounds]
                  .sort((a, b) => a.startDate.localeCompare(b.startDate))
                  .filter(r =>
                    (!daqqiFilterCourse || r.courseId === daqqiFilterCourse) &&
                    (!daqqiFilterInstructor || r.instructorId === daqqiFilterInstructor) &&
                    (!daqqiFilterDay || r.dayOfWeek === daqqiFilterDay) &&
                    (!daqqiFilterTimeSlot || r.timeSlot === daqqiFilterTimeSlot) &&
                    (!daqqiFilterStatus || (r.status || 'new') === daqqiFilterStatus) &&
                    (showFinished || daqqiFilterStatus === 'finished' || r.status !== 'finished') &&
                    (!daqqiFilterReception || r.receptionId === daqqiFilterReception)
                  )
                  .map((round, index) => {
                    return (
                      <DaqqiRoundRow
                        key={round.id}
                        index={index}
                        coursePath={coursePaths[round.courseId] || ''}
                        canChoosePath={canChoosePath}
                        canChangeStatus={canChangeStatus}
                        onChoosePath={bundleId => void chooseCoursePath(round.courseId, bundleId)}
                        round={round}
                        isAdmin={isAdmin}
                        resetDaqqiPayDraft={resetDaqqiPayDraft}
                        setDaqqiCommModal={setDaqqiCommModal}
                        localComms={localComms}
                        setDaqqiToskeenSubId={setDaqqiToskeenSubId}
                        deleteDaqqiRound={deleteDaqqiRound}
                        attendanceCounts={attendanceCounts}
                        navigate={navigate}
                        courses={courses}
                        subscribers={lookedUp}
                        bundles={bundles}
                        daqqiRounds={daqqiRounds}
                        daqqiExpandedId={daqqiExpandedId}
                        setDaqqiExpandedId={setDaqqiExpandedId}
                        setDaqqiEditRoundId={setDaqqiEditRoundId}
                        setDaqqiEditDraft={setDaqqiEditDraft}
                        setDaqqiAddClientsRoundId={setDaqqiAddClientsRoundId}
                        setDaqqiAddClientsSel={setDaqqiAddClientsSel}
                        setDaqqiPayModal={setDaqqiPayModal}
                        setDaqqiPostponeModal={setDaqqiPostponeModal}
                        setDaqqiTransferModal={setDaqqiTransferModal}
                        handleDaqqiMarkAttendance={handleDaqqiMarkAttendance}
                        handleDaqqiUnmarkAttendance={handleDaqqiUnmarkAttendance}
                        handleDaqqiMarkWeek={handleDaqqiMarkWeek}
                        handleRemoveAttendeeFromRound={handleRemoveAttendeeFromRound}
                        doUpdateRound={doUpdateRound}
                        notify={notify}
                      />
                    );
                  })}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <div className="overflow-x-auto pb-4">
          {(() => {
            const dayNamesAr: DaqqiDayOfWeek[] = ['الأحد', 'الاثنين', 'الثلاثاء', 'الأربعاء', 'الخميس', 'الجمعة', 'السبت'];
            const monthNamesAr = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
            // Two weeks from this Sunday, on Cairo's calendar. Each day is read
            // back in UTC because it was built as a UTC midnight.
            const todayStr = cairoDateOnly();
            const startOfWeek = cairoWeekStart(0);
            const days = Array.from({ length: 14 }, (_, i) => {
              const dateStr = cairoDaysAhead(i, startOfWeek);
              const d = new Date(`${dateStr}T00:00:00Z`);
              return { date: d, dayName: dayNamesAr[d.getUTCDay()], dateStr, monthName: monthNamesAr[d.getUTCMonth()], dayNum: d.getUTCDate() };
            });
            const renderWeek = (weekDays: typeof days, label: string) => (
              <div className="mb-5">
                <div className="text-xs font-bold text-gray-500 mb-2 px-1 flex items-center gap-2">
                  <span className="inline-block w-1 h-3.5 bg-primary-400 rounded-full" />
                  {label}
                </div>
                <div className="min-w-[980px] grid grid-cols-7 gap-2">
                  {weekDays.map(({ dayName, dateStr, monthName, dayNum }) => {
                    const dayRounds = [...daqqiRounds]
                      .filter(r => r.dayOfWeek === dayName)
                      .sort((a, b) => a.timeSlot.localeCompare(b.timeSlot));
                    const isToday = dateStr === todayStr;
                    return (
                      <div key={dateStr} className={`rounded-xl border transition-all ${isToday ? 'border-primary-400 shadow-md' : dayRounds.length > 0 ? 'border-gray-200 bg-white shadow-sm' : 'border-dashed border-gray-100 bg-gray-50/30'}`}>
                        <div className={`px-2 py-2.5 border-b text-center rounded-t-xl ${isToday ? 'border-primary-200 bg-primary-100/50' : 'border-gray-100 bg-gradient-to-b from-gray-50 to-white'}`}>
                          <span className={`text-[11px] font-extrabold ${isToday ? 'text-primary-700' : 'text-gray-700'}`}>{dayName}</span>
                          <div className={`text-[11px] font-semibold mt-0.5 ${isToday ? 'text-primary-600' : 'text-gray-500'}`}>{dayNum} {monthName}</div>
                          {isToday && <div className="text-[9px] text-primary-500 font-bold bg-primary-50 rounded-full px-2 mt-0.5 inline-block">اليوم</div>}
                          {dayRounds.length > 0 && <span className="block text-[10px] text-primary-500 font-bold mt-0.5">{dayRounds.length} روند</span>}
                        </div>
                        <div className="p-1.5 space-y-2 min-h-[80px]">
                          {dayRounds.map(r => {
                            const c = courses.find(x => x.id === r.courseId);
                            const isActive = r.status === 'active';
                            const isNew = (r.status || 'new') === 'new';
                            const cardBg = isActive ? 'bg-green-50 border-green-200 hover:border-green-400' : isNew ? 'bg-blue-50 border-blue-200 hover:border-blue-400' : 'bg-gray-50 border-gray-200 hover:border-gray-300';
                            const dotColor = isActive ? 'bg-green-500' : isNew ? 'bg-blue-400' : 'bg-gray-400';
                            const headingColor = isActive ? 'text-green-800' : isNew ? 'text-blue-800' : 'text-gray-600';
                            const statusBadge = isActive
                              ? <span className="text-[9px] bg-green-100 text-green-700 px-1.5 py-0.5 rounded-full font-bold">م {calcCurrentLecture(r.startDate, r.postponedWeeks)}</span>
                              : isNew
                                ? <span className="text-[9px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded-full font-bold">جديد</span>
                                : <span className="text-[9px] bg-gray-200 text-gray-500 px-1.5 py-0.5 rounded-full font-bold">منتهي</span>;
                            return (
                              <div key={r.id} className={`rounded-lg border p-2 cursor-pointer hover:shadow-md transition-all ${cardBg}`}
                                onClick={() => { setDaqqiView('table'); setDaqqiExpandedId(r.id); }}>
                                <div className="flex items-center justify-between gap-1 mb-1">
                                  <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded-full ${timeSlotColors[r.timeSlot] || ''}`}>{r.timeSlot}</span>
                                  <span className={`w-2 h-2 rounded-full flex-shrink-0 ${dotColor}`} />
                                </div>
                                <p className={`text-[11px] font-bold leading-tight truncate ${headingColor}`}>{c?.titleAr || c?.title || '—'}</p>
                                {r.instructorName && <p className="text-[10px] text-gray-500 truncate mt-0.5">{r.instructorName}</p>}
                                {r.receptionName && <p className="text-[10px] text-gray-400 truncate">👤 {r.receptionName}</p>}
                                <div className="flex items-center justify-between mt-1.5 gap-1">
                                  {statusBadge}
                                  <span className="text-[10px] bg-white/80 text-gray-600 font-bold px-1.5 py-0.5 rounded-full border border-gray-200">{r.attendees.length} ✦</span>
                                </div>
                                <p className="text-[9px] text-gray-400 mt-1 font-mono">{r.startDate}</p>
                                <button type="button"
                                  onClick={event => { event.stopPropagation(); setDaqqiAddClientsRoundId(r.id); setDaqqiAddClientsSel(new Set()); }}
                                  className="mt-1.5 w-full rounded-md border border-primary-200 bg-white/80 py-0.5 text-[10px] font-bold text-primary-700 hover:bg-primary-50">
                                  + إضافة عملاء
                                </button>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
            return (
              <div>
                {renderWeek(days.slice(0, 7), 'الأسبوع الحالي')}
                {renderWeek(days.slice(7, 14), 'الأسبوع القادم')}
              </div>
            );
          })()}
        </div>
      )}

      {/* New Round Modal */}
      {daqqiFormOpen && (
        <DaqqiNewRoundModal
          daqqiDraft={daqqiDraft}
          enrolledLabels={enrolledLabels}
          bundles={bundles}
          daqqiShowAllClients={daqqiShowAllClients}
          setDaqqiShowAllClients={setDaqqiShowAllClients}
          handleInitCreateRound={handleInitCreateRound}
          instructorOptions={instructorOptions}
          receptionOptions={receptionOptions}
          daqqiRooms={daqqiRooms}
          setDaqqiDraft={setDaqqiDraft}
          daqqiStep={daqqiStep}
          setDaqqiStep={setDaqqiStep}
          daqqiPendingRound={daqqiPendingRound}
          daqqiSelectedAttendees={daqqiSelectedAttendees}
          setDaqqiSelectedAttendees={setDaqqiSelectedAttendees}
          setDaqqiFormOpen={setDaqqiFormOpen}
          courses={courses}
          handleSaveNewRound={handleSaveNewRound}
        />
      )}

      {/* Add Clients Modal */}
      <DaqqiAddClientsModal
        daqqiAddClientsRoundId={daqqiAddClientsRoundId}
        enrolledLabels={enrolledLabels}
        setDaqqiAddClientsRoundId={setDaqqiAddClientsRoundId}
        daqqiRounds={daqqiRounds}
        courses={courses}
        bundles={bundles}
        branch={physicalBranch.key}
        daqqiAddClientsSel={daqqiAddClientsSel}
        setDaqqiAddClientsSel={setDaqqiAddClientsSel}
        daqqiAddClientsCourseSel={daqqiAddClientsCourseSel}
        setDaqqiAddClientsCourseSel={setDaqqiAddClientsCourseSel}
        handleAddClientsToRound={handleAddClientsToRound}
      />

      {daqqiAddClientModal && (
        <PaymentModal
          mode="new"
          subject={{ id: '', name: '' }}
          draft={newClientDraft}
          setDraft={setNewClientDraft}
          onSubmit={handleDaqqiAddNewClient}
          onClose={() => { setDaqqiAddClientModal(false); setNewClientDraft(blankPaymentDraft({ branch: physicalBranch.key })); }}
          requirePaymentApproval={requirePaymentApproval}
        />
      )}


      <DaqqiRoundEditorModal
        open={!!daqqiEditRoundId}
        roundCode={daqqiRounds.find((round) => round.id === daqqiEditRoundId)?.code}
        draft={daqqiEditDraft}
        setDraft={setDaqqiEditDraft}
        courses={courses}
        instructors={instructorOptions}
        receptionStaff={receptionOptions}
        rooms={daqqiRooms}
        daysOfWeek={daysOfWeek}
        timeSlots={timeSlotsList}
        onClose={() => setDaqqiEditRoundId('')}
        onSave={handleSaveEditRound}
      />

      {/* Pay Modal */}
      {daqqiPayModal && (() => {
        const paySubject = lookedUp.find(s => s.id === daqqiPayModal.subscriberId);
        return (
          <PaymentModal
            mode="subscriber"
            subject={{
              id: daqqiPayModal.subscriberId,
              name: paySubject?.name || daqqiPayModal.subscriberName,
              phone: paySubject?.phone,
              email: paySubject?.email,
              branch: paySubject?.branch,
              enrolledCourseIds: paySubject?.enrolledCourseIds, enrolledBundleIds: paySubject?.enrolledBundleIds,
              paymentHistory: paySubject?.paymentHistory,
              customPrices: paySubject?.customPrices,
              priorPaid: paySubject?.priorPaid,
              // The round the payment is opened from is a booking: its course is held, so
              // «قسط» lists it and «تكملة لمسار» can offer the tracks it belongs to.
              heldItemIds: (() => {
                const round = daqqiPayModal.roundId ? daqqiRounds.find(candidate => candidate.id === daqqiPayModal.roundId) : undefined;
                return round?.courseId ? [round.courseId] : [];
              })(),
              extraCertificateRequests: paySubject?.extraCertificateRequests,
            }}
            draft={daqqiPayDraft}
            setDraft={setDaqqiPayDraft}
            onClose={() => { setDaqqiPayModal(null); resetDaqqiPayDraft(); }}
            onSubmit={handleDaqqiPay}
            requirePaymentApproval={requirePaymentApproval}
          />
        );
      })()}

      <DaqqiTransferRoundModal
        modal={daqqiTransferModal}
        rounds={daqqiRounds}
        subscribers={lookedUp}
        courses={courses}
        onClose={() => setDaqqiTransferModal(null)}
        onConfirm={handleDaqqiTransfer}
      />

      <DaqqiToskeenRoundModal
        subscriberId={daqqiToskeenSubId}
        rounds={daqqiRounds}
        subscribers={lookedUp}
        courses={courses}
        onClose={() => setDaqqiToskeenSubId(null)}
        onConfirm={handleDaqqiToskeen}
      />

      <DaqqiPostponeRoundModal
        modal={daqqiPostponeModal}
        setModal={(next) => setDaqqiPostponeModal(next)}
        rounds={daqqiRounds}
        courses={courses}
        onClose={() => setDaqqiPostponeModal(null)}
        onConfirmStartDate={handleDaqqiPostponeStartDate}
        onUpdateRound={doUpdateRound}
        notify={notify}
      />
      {daqqiCommModal && (
        <ClientContactDialog
          subscriber={{ id: daqqiCommModal.subscriberId, name: daqqiCommModal.subscriberName }}
          initialType={daqqiCommModal.type}
          notify={notify}
          onClose={() => setDaqqiCommModal(null)}
          onSaved={entry => {
            const record = { id: entry.id, type: entry.type as CommunicationRecord['type'], date: entry.date, notes: entry.notes, outcome: entry.outcome || undefined, nextFollowUp: entry.nextFollowUp || undefined, staffName: entry.staffName || undefined };
            setLocalComms(prev => ({ ...prev, [daqqiCommModal.subscriberId]: [...(prev[daqqiCommModal.subscriberId] || []), record] }));
            void reloadSubscribers();
          }}
        />
      )}
    </article>
  );
};

export default DaqqiScheduleTab;
