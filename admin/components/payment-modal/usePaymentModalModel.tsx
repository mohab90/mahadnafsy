// The payment dialog's state and everything worked out from it: the draft and its setter, the catalogue prices and
// the branch tier, what the client holds and has paid, the totals, the photos, the housing, and the submit handler.
// PaymentModal.tsx draws it; the sections beside this file (PaymentItemSection, PaymentExtrasSection,
// PaymentPersonSection) draw their parts of it from the same model.
import { itemTitle } from '../../lib/itemTitle';
import { useEffect, useState } from 'react';
import { useCanEditClientIdentity } from '../../lib/clientIdentity';
import { arabicReason } from '../../lib/apiErrorText';
import { attachPhotosToNextPayment, fetchClientPhotoLinks, photoNeeds, uploadClientPhoto, uploadExpenseReceipt, useDriveConfigured, type PhotoKind, type PhotoLinks, type PhotoLinksOnFile } from '../../lib/drivePhotos';
import { useCrmData, useStaticData } from '../../context/siteDataSlices';
import { useEnsureSiteLists } from '../../context/SiteDataContext';
import { useCertificateCatalog } from '../../lib/certificateCatalog';
import { useClientMoney } from '../../lib/clientMoney';
import { mysqlAdmin } from '../../lib/mysqlapi';
import { attributeNextPayment } from '../../lib/paymentAttribution';
import { forgetReceipts, takeIncomeLabel, takeReceiptLabel } from '../../lib/lastReceipt';
import type { DaqqiRound } from '../../types';
import { toEgp } from '../../lib/money';
import { boxesInCurrency, usePaymentBoxes } from '../../lib/paymentMethods';
import { isDokkiCashBox, isDokkiVisa, needsOperationNumber } from '../../../shared/paymentMethods';
import { useSitePrice } from '../../lib/useSitePrice';
import { confirmDialog } from '../../../shared/ui/confirmDialog';
import { hasPermission, type PermissionKey, type RoleKey } from '../../constants/permissions';
import { getCatalogPricing, tierForBranch, type CatalogPricing, type TierPrice } from '../../lib/catalogPricing';
import { arabicNameProblem, englishNameProblem, nationalIdIsEgyptian, nationalIdProblem } from '../../lib/bookingIdentity';
import { cairoDateOnly } from '../../../shared/cairoDate';
import { certificateDetailsProblem as certificateDetailsIssue, hasExtraCertificate } from './certificateDetails';
import { priceIn, useExtraItemsCatalog } from '../../lib/extraItemsCatalog';
import { namesOnFile, type ExtraPayItem, type PaymentDraft } from './paymentDraft';
import { type PrintData } from './PrintReceiptModal';
import { clientHoldings } from './clientHoldings';
import type { PaymentModalProps } from './paymentModalTypes';
import { bookingBoxes, bookingBranchOptions, bookingTiers, deskBranchOf, startingBranch } from './bookingChoices';

/** A difference under this many pounds is a transfer's leftover, not a balance — the server's rule is api/lib/smallLeftover.js. */
const SMALL_LEFTOVER_EGP = 200;

export function usePaymentModalModel({
  mode, subject, draft, setDraft, onSubmit, onClose,
  requirePaymentApproval, lockPrice = false, branchOptions: offeredBranches = [], instituteName = 'معهد الدراسات النفسية',
  subjectOptions, subjectSearch, onSubjectChange,
  branchLabel,
}: PaymentModalProps) {
  const { courses, bundles, content, authUser, isAdmin } = useStaticData();
  const { staffMembers, daqqiRounds, currentStaff } = useCrmData();
  // The rounds a booking can join — opened from any screen, so it asks for them.
  useEnsureSiteLists(['daqqiRounds']);
  // «رجع يظهر للمديرين ولحساب هنا فقط انه يدخل سعر مختلف للعميل».
  const canSetPrice = isAdmin || hasPermission(currentStaff
    ? { role: currentStaff.role as RoleKey, permissions: currentStaff.permissions as PermissionKey[] | undefined } : null,
    'set_client_price');
  // The certificates «تسعير الشهادات» lists — its own, not eight written here.
  const certCatalog = useCertificateCatalog();
  const extraItems = useExtraItemsCatalog();
  const [printData, setPrintData] = useState<PrintData | null>(null);
  // What this client owes, from the server, fresh every time the dialog opens and after any change (lib/clientMoney.ts): the price a held course is booked at
  // and every certificate's price come from here, never from the copy of the client the caller happened to hold.
  const { money, loading: moneyLoading, failed: moneyFailed, refetch: refetchMoney } = useClientMoney(mode === 'subscriber' ? subject.id : null);
  // Escape closes the dialog and focus starts inside it. The Daqqi desk had
  // this on its own copy of this modal and every other payment screen did not;
  // now they are the same screen, it belongs here. Called before the printData
  // early return below, and told whether it is live — a hook after a return
  // runs on some renders and not others.
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState('');
  // The pictures a certificate or a carnet asks for: to Google Drive at once, and only
  // the link is kept (lib/drivePhotos.ts). A client who already has one on file is not asked again.
  const driveOn = useDriveConfigured();
  const [photos, setPhotos] = useState<PhotoLinks>({});
  const [photoOnFile, setPhotoOnFile] = useState<PhotoLinksOnFile>({ personal: null, id: null, qualification: null });
  const [photoBusy, setPhotoBusy] = useState<PhotoKind | null>(null);
  const [photoError, setPhotoError] = useState('');
  // «صورة التحويل» (9 Dec 2026): the transfer's screenshot, to Drive at once; its link rides on the payment so the accountant opens it while confirming.
  const [transferProof, setTransferProof] = useState('');
  const [transferBusy, setTransferBusy] = useState(false);
  const [transferError, setTransferError] = useState('');
  useEffect(() => {
    // Never another client's links while this one's are on their way.
    setPhotoOnFile({ personal: null, id: null, qualification: null });
    if (mode !== 'subscriber' || !subject.id) return undefined;
    let alive = true;
    fetchClientPhotoLinks(subject.id).then(links => { if (alive) setPhotoOnFile(links); });
    return () => { alive = false; };
  }, [mode, subject.id]);
  // «الدفعة دي جت عن طريق مين؟» — the owner records payments from an account
  // with no staff row, so without this none of them names whose money it was.
  // An admin login with no staff row is the owner, matched as useSignedInStaff does.
  const ownEmail = String(authUser?.email || '').toLowerCase().trim();
  const asksWhoBroughtIt = isAdmin && mode !== 'new'
    && !staffMembers.some(member => String(member.email || '').toLowerCase().trim() === ownEmail);
  const [broughtBy, setBroughtBy] = useState('');
  // «تكملة»: the course being completed into a track; '' when not upgrading.
  const [upgradeFrom, setUpgradeFrom] = useState<string | null>(null);

  const d = draft;
  const set = (partial: Partial<PaymentDraft>) => setDraft({ ...d, ...partial });
  // No Tagamoa among the branches (stopped), and a lead booked from its row starts on its own branch (bookingChoices.ts).
  const branchOptions = bookingBranchOptions(offeredBranches);
  useEffect(() => {
    if (mode !== 'lead') return;
    const start = startingBranch(d.branch, subject?.branch);
    if (start !== (d.branch || '')) set({ branch: start });
  }, [mode, subject?.branch]); // eslint-disable-line react-hooks/exhaustive-deps

  // The real name is often already on file: a client booked before, or a lead
  // that typed it. Offered, not assumed — the desk still confirms it.
  // The English name too (QA item 9): the dialog filled the Arabic one only, and asked for the English one for every new certificate of a client whose file has it.
  useEffect(() => {
    const offered = namesOnFile(d, { mode, name: subject.name, nameEn: subject.nameEn });
    if (Object.keys(offered).length) setDraft({ ...d, ...offered });
    // Once per client opened: on the draft it would refill a name the desk has just cleared.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subject.id]);

  // Each course's price per branch (api/lib/priceTiers.js), read once per opening.
  const [catalogPricing, setCatalogPricing] = useState<CatalogPricing | null>(null);
  const [pricingError, setPricingError] = useState('');
  useEffect(() => {
    let alive = true;
    getCatalogPricing()
      .then(result => { if (alive) setCatalogPricing(result); })
      .catch(() => { if (alive) setPricingError('تعذر تحميل أسعار الفروع — حدّث الصفحة'); });
    return () => { alive = false; };
  }, []);

  // «تسكين»: a Dokki or Tagamoa booking can seat the client in a round as it is
  // recorded. The button shows once the booking's branch is one of them (see
  // bookingBranch below) and there are open rounds there.
  const [housingOpen, setHousingOpen] = useState(false);
  // «مسار»: the course picker lists the catalogue's tracks only.
  const [tracksOnly, setTracksOnly] = useState(false);
  // The dashboard loads the rounds for manage_daqqi alone; anyone else booking a
  // client there reads the booking list (api/routes/daqqi-rounds.js for-booking).
  const [bookingRounds, setBookingRounds] = useState<DaqqiRound[]>([]);

  // Who this payment is for. In 'new' mode they do not exist yet, so it is
  // whoever is being typed into the form.
  const personName = mode === 'new' ? (d.name || '').trim() : subject.name;
  // A number changed in the confirmation line (components/PhoneConfirm.tsx) holds for the rest of this booking.
  const [phoneNow, setPhoneNow] = useState<string | null>(null);
  const [phone2Now, setPhone2Now] = useState<string | null>(null);
  const personPhone = mode === 'new' ? (d.phone || '').trim() : (phoneNow ?? subject.phone);
  const personPhone2 = mode === 'new' ? (d.phone2 || '').trim() : (phone2Now ?? subject.phone2 ?? '');

  // ── Helpers ────────────────────────────────────────────────────────────
  const sysPrice = (courseId: string): number => {
    if (!courseId) return 0;
    if (courseId.startsWith('bundle:')) {
      const b = bundles.find(bx => bx.id === courseId.replace('bundle:', ''));
      return (b?.price as unknown as Record<string, number>)?.[d.currency] || (b?.price as unknown as Record<string, number>)?.EGP || 0;
    }
    const c = courses.find(cx => cx.id === courseId);
    return (c?.price as unknown as Record<string, number>)?.[d.currency] || (c?.price as unknown as Record<string, number>)?.EGP || 0;
  };

  const courseLabel = (courseId: string): string => {
    return itemTitle(courseId, null, courses, bundles);
  };

  // A new course booking is priced by the branch tier the desk picks, after the course.
  const tierBooking = d.paymentType === 'course' && d.bookingType === 'new_booking' && upgradeFrom === null;
  const itemPricing = d.courseId && catalogPricing
    ? (d.courseId.startsWith('bundle:')
      ? catalogPricing.items.bundle[d.courseId.replace('bundle:', '')]
      : catalogPricing.items.course[d.courseId])
    : undefined;
  // The tiers this desk may book at (bookingChoices.ts): never the stopped Tagamoa, and at the Dokki desk only Dokki's.
  const tierOptions: TierPrice[] = bookingTiers(itemPricing?.tiers || [], deskBranchOf(currentStaff?.role));
  const chosenTier = tierBooking ? tierOptions.find(tier => tier.key === d.priceTier) : undefined;
  const tierPct = Number(d.tierDiscountPct) || 0;
  const tierPx = chosenTier?.price != null
    ? (tierPct ? Math.round(chosenTier.price * (100 - tierPct) / 100)
      : d.useDiscount && chosenTier.discountPrice != null ? chosenTier.discountPrice : chosenTier.price)
    : null;
  // The branch the booking is for: the branch price chosen, else the client's.
  // An online client booked at the Dokki price kept their own branch here, so
  // «تسكين العملاء» never appeared for them.
  const bookingBranch = String(chosenTier?.branch || (mode === 'subscriber' ? (subject.coursePlacements?.[d.courseId] || subject.branch || d.branch) : d.branch) || '')
    .toUpperCase().replace(/[-\s]/g, '_');
  const housesClients = bookingBranch === 'DAQQI' || bookingBranch === 'TAGAMOA';
  const storeHasRounds = (daqqiRounds || []).length > 0;
  useEffect(() => {
    if (!housesClients || storeHasRounds || d.bookingType !== 'new_booking') return;
    let alive = true;
    mysqlAdmin.listDaqqiRoundsForBooking(bookingBranch)
      .then(rows => { if (alive) setBookingRounds(rows as unknown as DaqqiRound[]); })
      .catch(() => { if (alive) setBookingRounds([]); });
    return () => { alive = false; };
  }, [housesClients, storeHasRounds, bookingBranch, d.bookingType]);
  const housingRounds = (storeHasRounds ? daqqiRounds || [] : bookingRounds)
    .filter(round => !round.branch || String(round.branch).toUpperCase() === bookingBranch);
  const canHouse = housesClients && d.bookingType === 'new_booking' && housingRounds.length > 0;
  const housingRound = d.daqqiRoundId ? housingRounds.find(round => round.id === d.daqqiRoundId) : undefined;
  const chooseTier = (tier: TierPrice) => set({
    priceTier: tier.key,
    useDiscount: false,
    tierDiscountPct: 0,
    customPriceOn: false,
    currency: tier.currency,
    // A lead or a new client is booked at the branch the price belongs to.
    ...(mode !== 'subscriber' ? { branch: tier.branch } : {}),
  });
  // An added course, priced at the booking's tier.
  const extraTierPrice = (item: ExtraPayItem): number | null => {
    if (!tierBooking || item.type !== 'course' || !item.courseId || !catalogPricing || !d.priceTier) return null;
    const tier = (item.courseId.startsWith('bundle:')
      ? catalogPricing.items.bundle[item.courseId.replace('bundle:', '')]
      : catalogPricing.items.course[item.courseId])?.tiers.find(row => row.key === d.priceTier);
    if (tier?.price == null) return null;
    return item.useDiscount && tier.discountPrice != null ? tier.discountPrice : tier.price;
  };
  // Picking a course preselects the tier of the branch already known, when it has a price.
  const pickCourse = (courseId: string) => {
    const pricing = courseId && catalogPricing
      ? (courseId.startsWith('bundle:') ? catalogPricing.items.bundle[courseId.replace('bundle:', '')] : catalogPricing.items.course[courseId])
      : undefined;
    const known = tierForBranch(mode === 'subscriber' ? (subject.branch || d.branch) : d.branch);
    const tier = pricing?.tiers.find(row => row.key === (d.priceTier || known) && row.price != null);
    set({
      courseId, customExpected: '', discountPct: '', useDiscount: false, tierDiscountPct: 0, customPriceOn: false,
      priceTier: tier?.key || '',
      ...(tier ? { currency: tier.currency } : {}),
    });
  };

  const _sysPx = sysPrice(d.courseId);
  // The price this client agreed for this course: their own price on file, or
  // what their booking recorded. The catalogue is only the starting point for a
  // course they have not booked.
  const heldLine = money && d.courseId ? money.items.find(line => line.item === d.courseId && line.currency === d.currency) : undefined;
  const _agreedPx = heldLine && (heldLine.source === 'client' || heldLine.source === 'booking') ? heldLine.agreed : 0;
  const _basePx = _agreedPx > 0 ? _agreedPx : _sysPx;
  const _customExp = Number(d.customExpected) || 0;
  const _discPct = Number(d.discountPct) || 0;
  const _clientPx = canSetPrice && d.customPriceOn ? Number(d.customExpected) || 0 : 0;
  const _effPx = tierBooking
    ? (_clientPx > 0 ? _clientPx : _agreedPx > 0 ? _agreedPx : tierPx ?? 0)
    : (_customExp > 0 ? _customExp : (_discPct > 0 && _basePx > 0 ? Math.round(_basePx * (1 - _discPct / 100)) : _basePx));
  // A discount is on a course's price: a certificate's price set beside its course's catalogue price read «(بعد الخصم)» with no discount (18 Dec 2026 live test).
  const _hasDiscount = d.paymentType !== 'course' ? false
    : tierBooking ? Boolean(tierPct || (d.useDiscount && chosenTier?.discountPrice != null)) : (_effPx > 0 && _sysPx > 0 && _effPx < _sysPx);
  const _amtPaid = Number(d.amount) || 0;
  // The price the site shows for this course, for cash and for instalments, proposed to the desk. «السعر الرسمي السيستم طبعا» (4 Dec 2026): the reference is
  // the system's price, so only a price below it asks for a reason (belowOfficial), never a price that differs from the site's.
  // The client's own price on the site: a non-Egyptian resident (the desk's pick, the tier, or the client's file) is quoted the non-Egyptian price, anyone else the Egyptian one.
  const siteAudience: 'egyptian' | 'foreign' = String(d.priceTier || '').endsWith('_FOREIGN') || String(d.certNationality || money?.nationality || '').toLowerCase() === 'non_egyptian_egypt'
    ? 'foreign' : 'egyptian';
  const sitePrice = useSitePrice(d.paymentType === 'course' ? d.courseId : '', d.currency, siteAudience);
  // «اي حجز جديد لعميل جديد غير السعر الرسمي بتاع الكورس يبقي اجباري يدخل سبب الخصم» (3 Dec 2026): a client with no money yet, booked below the branch's own
  // price, says why — the server refuses it without (DISCOUNT_REASON_REQUIRED) and keeps the reason on the payment.
  // What the client has paid is the server's (GET /admin/clients/:id/money), never summed from rows here.
  // 4 Dec 2026, «السعر الرسمي السيستم»: any new booking below the system's price says why — a returning client's too (the server insists for a new client).
  const belowOfficial = tierBooking && _agreedPx <= 0 && chosenTier?.price != null && _effPx > 0 && _effPx < chosenTier.price;
  const priceReasonMissing = belowOfficial && !String(d.priceReason || '').trim();
  // The reason travels in the payment's note (and, for a discount, as priceReason for the server's check).
  const withReason = (draft: PaymentDraft): PaymentDraft => (belowOfficial && String(d.priceReason || '').trim()
    ? { ...draft, note: [draft.note, `سبب الخصم: ${String(d.priceReason).trim()}`].filter(Boolean).join(' | ') } : draft);
  const noteField = (
    <div>
      <label className="block text-xs font-bold text-gray-600 mb-1.5">ملاحظة <span className="text-gray-400 font-normal">(اختياري)</span></label>
      <input
        type="text" placeholder="اختياري"
        value={d.note}
        onChange={e => set({ note: e.target.value })}
        className="w-full border border-gray-200 rounded-xl px-3 py-2 text-sm"
      />
    </div>
  );
  const _extraTotal = (d.extraItems || []).reduce((s, i) => s + (Number(i.amount) || 0), 0);
  const _grandTotal = _amtPaid + _extraTotal;
  const _remaining = _effPx > 0 && _amtPaid > 0 ? Math.max(0, _effPx - _amtPaid) : 0;

  // What the client holds and has paid towards each (payment-modal/clientHoldings.ts): refunds and failed payments are
  // not money collected, and a course counts as held by its enrolment, its money, its agreed price or its housing.
  const { enrolledOptions, heldCids, moneyFor } = clientHoldings(subject, courses, bundles, d.currency, money);

  // The totals bar: every course and track they hold, at the price agreed.
  // It summed only bookings that had recorded a price — a quarter had none —
  // and counted certificate and book money as paid towards the courses.
  // «تكملة يعني العميل يحول الكورس الصغير لمسار»: a course they hold that some
  // track contains, and the tracks it can grow into.
  const tracksHolding = (courseId: string) => bundles.filter(b => (b.courses || []).some(course => course.id === courseId));
  // «إعادة»: only for a client who holds a course (not a track) — the one they take again.
  const [retakeOpen, setRetakeOpen] = useState(false);
  // 29 Nov 2026 («زر الاعاده مش بيفتح كل الكورسات والمسارات»): every course and track the client holds, and each course inside a held track
  // (it carries the track's remainder: the server checks the track was paid up, api/lib/courseRetake.js).
  const retakeOptions = [...enrolledOptions, ...enrolledOptions.filter(opt => opt.isBnd).flatMap(track =>
    (bundles.find(b => `bundle:${b.id}` === track.cid)?.courses || []).map(course => ({
      ...track, cid: course.id, label: `${course.titleAr || course.title} (من ${track.label})`, isBnd: false,
    })))].filter((opt, index, all) => all.findIndex(other => other.cid === opt.cid) === index);
  const canRetake = mode === 'subscriber' && Boolean(subject.id) && retakeOptions.length > 0;
  const upgradeCandidates = mode === 'subscriber' && subject.id
    ? enrolledOptions.filter(opt => !opt.isBnd && tracksHolding(opt.cid).length > 0)
    : [];
  const upgrading = upgradeFrom !== null;
  const upgradeSource = upgrading ? enrolledOptions.find(opt => opt.cid === upgradeFrom) : undefined;

  const payTotalExpected = enrolledOptions.reduce((s, opt) => s + (opt.px || 0), 0);
  const payTotalPaid = enrolledOptions.reduce((s, opt) => s + opt.paid, 0);
  const payRemaining = Math.max(0, payTotalExpected - payTotalPaid);

  // Each certificate at the price the server says (agreed for this client, else the price list's) and what it has been paid.
  const certRequests = (subject.extraCertificateRequests || []).map(request => {
    const line = money?.certificates.find(entry => entry.id === request.id);
    return line ? { ...request, price: line.agreed || undefined, paidAmount: line.paid, priorPaid: line.priorPaid } : request;
  });

  // Base price per certificate type, from الإعدادات ← تسعير الشهادات.
  //
  // Picking a type used to show no price at all unless the client already had a
  // certificate request carrying one, so a first-time certificate had nothing to
  // pay against and the amount had to be typed from memory. The settings hold
  // four tiers per type; the tier follows the payment currency, since that is
  // what the rest of this dialog is already denominated in.
  //
  // In pounds the list has two prices, the Egyptian's and the resident non-Egyptian's: «سعر العميل الغير مصري مختلف ليه بيظهر
  // للموظفين كأنه مصري». A request already open carries its client's nationality, which picks between them (the server
  // reads the list the same way: api/lib/certificatePricing.js basePriceForCurrency).
  const certBasePrice = (type: string, currency: string): number => {
    const tiers = certCatalog.map[type];
    if (!tiers) return 0;
    if (currency === 'SAR') return Number(tiers.residentSAR) || 0;
    if (currency === 'USD') return Number(tiers.foreignUSD) || 0;
    // An open request carries its client's nationality; a new certificate takes the one the desk picked.
    const nationality = d.certReqId ? certRequests.find(request => request.id === d.certReqId)?.nationality : (d.certNationality || money?.nationality || '').toLowerCase();
    // Dokki is in pounds: a nationality priced in riyals or dollars is the list's figure at the rate, as the server reads it (api/lib/certificatePayments.js dokkiForeignPrice).
    if (bookingBranch === 'DAQQI' && !d.certReqId && (nationality === 'saudi_resident' || nationality === 'international')) {
      const foreign = nationality === 'saudi_resident' ? Number(tiers.residentSAR) : Number(tiers.foreignUSD);
      if (foreign > 0) return Math.round(toEgp(foreign, nationality === 'saudi_resident' ? 'SAR' : 'USD') * 100) / 100;
    }
    if (nationality === 'non_egyptian_egypt') return Number(tiers.residentEGP) || Number(tiers.egyptianEGP) || 0;
    return Number(tiers.egyptianEGP) || Number(tiers.residentEGP) || 0;
  };

  // Whatever الإعدادات lists, plus every box the institute has actually
  // collected into. The settings key has never been saved on this tenant, so
  // the configured half is a fallback written in code and the second half is
  // where «فودافون كاش 2020» and the other nine come from.
  // Every registered box, for a branch's staff too (the owner, 26 Nov 2026: a branch client may pay on an online wallet and be recorded from
  // the branch). An expense still leaves the branch's own boxes only (api/lib/branchBooks.js assertOwnBranchBox).
  // Only the boxes that hold the payment's currency: a pound payment into the riyal box is refused by the server.
  // And an online booking is not paid into a Dokki box (bookingChoices.ts).
  const paymentMethods: string[] = bookingBoxes(boxesInCurrency(usePaymentBoxes(content['finance.payment_methods']), d.currency), bookingBranch);
  // A box picked before the currency changed is not one of them any more: the choice is cleared, not sent.
  useEffect(() => {
    if (d.paymentMethod && !paymentMethods.includes(d.paymentMethod)) set({ paymentMethod: '' });
  }, [d.paymentMethod, paymentMethods.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  // In 'new' mode the amount may be zero — enrolling a customer without
  // taking money yet is a real thing the desk does — but a name and a number
  // are not optional, because they are the only way to find the person again.
  const hasIdentity = !!(d.name || '').trim() && !!(d.phone || '').trim();
  const subjectChosen = (!subjectOptions && !subjectSearch) || !!subject.id;
  // A tier-priced booking needs its price and the client's real name.
  const tierProblem = tierBooking && d.courseId
    ? (pricingError || (moneyLoading ? 'بنحمّل سعر العميل…' : moneyFailed ? 'مقدرناش نجيب سعر العميل — حدّث الصفحة' : '') || (!chosenTier ? 'اختار الفرع عشان يظهر السعر' : tierPx == null ? 'الكورس ده مش متسعّر للفرع ده — حط سعره من صفحة الكورس' : '')
      || ((d.extraItems || []).some(item => item.type === 'course' && item.courseId && extraTierPrice(item) == null)
        ? 'في كورس مضاف مش متسعّر للفرع ده' : ''))
    : '';
  // The client's nationality decides which ID is asked for, not the price (lib/bookingIdentity.ts).
  const egyptianId = nationalIdIsEgyptian({ nationality: subject.nationality, priceTier: chosenTier?.key });
  // An existing client's name is not a rep's to change (lib/clientIdentity.ts): shown as it is, never asked for, never a reason to refuse the booking.
  const canEditIdentity = useCanEditClientIdentity();
  const nameLocked = mode === 'subscriber' && !canEditIdentity;
  const identityProblem = tierBooking && d.courseId
    ? ((nameLocked ? '' : arabicNameProblem(d.nameAr)) || englishNameProblem(d.nameEn) || nationalIdProblem(d.nationalId, egyptianId)
      || (d.phoneConfirmed ? '' : 'أكّد رقم التليفون مع العميل'))
    : '';
  // A certificate is paid as one of the catalogue's types or on a request
  // already open — the main item and any extra one. Sent without either, the
  // server refused it in English: 17 times on 5–7 Oct.
  // A NEW certificate request (no request picked): its course, and the client's English name — the certificate prints in English (17 Nov 2026).
  // An added certificate row is a new request for the course chosen above, and asks the same (26 Nov 2026).
  const extraCertificate = d.paymentType !== 'certificate' && hasExtraCertificate(d);
  const certificateDetailsProblem = (d.paymentType === 'certificate' && !d.certReqId && !!d.certType) || extraCertificate
    ? (!d.courseId ? 'اختار الكورس (أو المسار) اللي الشهادة بتاعته فوق' : certificateDetailsIssue({ nameEn: d.nameEn, startDate: d.courseStartDate, endDate: d.courseEndDate }, cairoDateOnly()))
    : '';
  // The course's dates are the client's, kept once per course (client_course_dates, api/lib/certificateData.js): a second certificate for a course whose dates are on
  // file starts with them, instead of asking the desk again (17 Dec 2026, the owner: «مينفعش تتطلب كل شوية او مع كل شهادة — بتتسجل مرة وخلاص»).
  const asksCertificateDates = (d.paymentType === 'certificate' && !d.certReqId && !!d.certType) || extraCertificate;
  const [datesOnFile, setDatesOnFile] = useState<Record<string, { start: string | null; end: string | null }> | null>(null);
  useEffect(() => {
    if (!asksCertificateDates || mode !== 'subscriber' || !subject.id || datesOnFile) return undefined;
    let alive = true;
    mysqlAdmin.adminGet<{ courses?: { courseId: string; start: string | null; end: string | null }[] }>(`/admin/subscribers/${encodeURIComponent(subject.id)}/certificate-data`)
      .then(reply => { if (alive) setDatesOnFile(Object.fromEntries((reply?.courses || []).map(course => [String(course.courseId), { start: course.start, end: course.end }]))); })
      .catch(() => { if (alive) setDatesOnFile({}); }); // a role that cannot read the client's certificate data types the dates, as before
    return () => { alive = false; };
  }, [asksCertificateDates, mode, subject.id, datesOnFile]);
  useEffect(() => {
    const onFile = asksCertificateDates && d.courseId ? datesOnFile?.[String(d.courseId)] : null;
    if (!onFile || d.courseStartDate || d.courseEndDate || (!onFile.start && !onFile.end)) return;
    set({ courseStartDate: onFile.start || '', courseEndDate: onFile.end || '' });
  }, [asksCertificateDates, d.courseId, datesOnFile]); // eslint-disable-line react-hooks/exhaustive-deps
  const certificatesTyped = (d.paymentType !== 'certificate' || !!d.certReqId || !!d.certType)
    && (d.extraItems || []).every(item => item.type !== 'certificate' || !(Number(item.amount) > 0) || !!item.certType);
  // «شهادة البورد لازم صورة، والكارنيه لازم صورة، واي توثيق لازم صورة الهوية» — asked for
  // only once Drive is set up, so a missing setting does not stop the desk booking.
  const photoNeed = photoNeeds(d, type => certCatalog.label(type));
  const photoMissing = driveOn === true && photoBusy === null && (
    (photoNeed.personal === 'required' && !photos.personal && !photoOnFile.personal)
    || (photoNeed.id === 'required' && !photos.id && !photoOnFile.id));
  const pickPhoto = async (kind: PhotoKind, file: File | undefined) => {
    if (!file) return;
    setPhotoBusy(kind);
    setPhotoError('');
    try {
      const url = await uploadClientPhoto(file, kind, { clientName: personName });
      setPhotos(previous => ({ ...previous, [kind]: url }));
    } catch (error) {
      setPhotoError(arabicReason(error, 'تعذّر رفع الصورة'));
    } finally {
      setPhotoBusy(null);
    }
  };
  const pickTransferProof = async (file: File | undefined) => {
    if (!file) return;
    setTransferBusy(true);
    setTransferError('');
    try {
      setTransferProof(await uploadExpenseReceipt(file, `تحويل-${personName || ''}`));
    } catch (error) {
      setTransferError(arabicReason(error, 'تعذّر رفع صورة التحويل'));
    } finally {
      setTransferBusy(false);
    }
  };
  // The sender's name and number and the operation number are optional (owner, 17 Nov 2026); a transfer, a wallet or InstaPay without its number gets the reminder that it is what stops one transfer being recorded twice.
  const referenceMissing = needsOperationNumber(d.paymentMethod) && !String(d.transactionId || '').trim();
  // Why «تسجيل الدفعة» is off, in words under the buttons — the first thing missing (16 Nov 2026 report, suggestion 9: a disabled button that does not say why stops a new employee).
  const paying = mode !== 'new' || _amtPaid > 0;
  const blockReason = !subjectChosen ? 'اختار العميل الأول'
    : !certificatesTyped ? 'اختار نوع الشهادة'
    : certificateDetailsProblem || (photoBusy !== null || transferBusy ? 'استنى لحد ما الصورة تترفع' : photoMissing ? 'ارفع الصورة المطلوبة' : '')
    || (priceReasonMissing ? 'اكتب سبب الخصم — السعر أقل من السعر الرسمي' : '') || tierProblem || identityProblem
    || (mode === 'new' && !hasIdentity ? 'اكتب اسم العميل ورقم تليفونه' : '')
    || (mode !== 'new' && !(_amtPaid > 0) ? 'اكتب المبلغ المدفوع' : '')
    || (paying && !d.paymentMethod ? 'اختار وسيلة الدفع' : '')
    || (mode === 'new' && paying && d.paymentType === 'course' && !d.courseId ? 'اختار الكورس' : '')
    || (mode === 'lead' && !d.branch ? 'اختار الفرع' : '')
    || (mode !== 'new' && upgrading && !(!!upgradeFrom && d.courseId.startsWith('bundle:')) ? 'اختار المسار اللي العميل هيترقّى له' : '');
  const isValid = !blockReason;
  // Cash taken into the Dokki box at a desk is confirmed as it is entered (api/lib/paymentApprovalPolicy.js confirmsOnEntry, paymentChannels.js isCash): the summary said «بانتظار المحاسب» (16 Nov 2026 report, Dokki).
  const CASH_TAKERS = ['admin', 'manager', 'accountant', 'support', 'online_manager', 'sales_collection_manager', 'daqqi_manager', 'tagamoa_manager', 'reception_daqqi', 'reception_tagamoa'];
  // 19 Nov 2026: the Dokki cash box and the Dokki visa, and nothing else («خزنة الدقي - انستا باي» waits for review and a transfer).
  const confirmsOnEntry = (isDokkiCashBox(d.paymentMethod) || isDokkiVisa(d.paymentMethod))
    && (isAdmin || CASH_TAKERS.includes(String(currentStaff?.role || '').toLowerCase()));

  // ── Build print data ───────────────────────────────────────────────────
  const buildPrintData = (): PrintData => {
    // A carnet or a book is its own service: the receipt carries its price and its balance, not the linked course's.
    const itemService = d.paymentType === 'carneh' || d.paymentType === 'book';
    const chosenService = itemService ? extraOptions.find(option => option.label === d.itemTitle) : undefined;
    const servicePrice = itemService ? (chosenService ? priceIn(chosenService, d.currency) : 0) || _amtPaid : 0;
    const prevPaid = itemService ? 0 : (moneyFor(d.courseId)?.paid ?? 0);
    const extraTotalForPrint = (d.extraItems || []).filter(i => i.amount && Number(i.amount) > 0).reduce((s, i) => s + Number(i.amount), 0);
    const newTotal = prevPaid + _amtPaid + extraTotalForPrint;
    const remaining = itemService ? Math.max(0, servicePrice - newTotal) : (_effPx > 0 ? Math.max(0, _effPx - newTotal) : 0);
    const staffName = authUser?.displayName || authUser?.email?.split('@')[0] || 'موظف';
    const label = itemService ? (d.itemTitle || (d.paymentType === 'carneh' ? 'كارنيه' : 'كتاب')) : (courseLabel(d.courseId) || d.paymentType);
    return {
      subName: personName,
      phone: personPhone,
      courseName: label,
      items: [
        { label, amount: _amtPaid, currency: d.currency },
        ...(d.extraItems || []).filter(i => Number(i.amount) > 0).map(i => ({
          label: i.label || courseLabel(i.courseId || '') || i.type,
          amount: Number(i.amount),
          currency: d.currency,
        })),
      ],
      total: _amtPaid + extraTotalForPrint,
      currency: d.currency,
      method: d.paymentMethod,
      date: d.date,
      note: d.note || undefined,
      bookingType: d.bookingType,
      courseExpected: itemService ? servicePrice : _effPx,
      prevPaid,
      remaining,
      staffName,
      transactionId: d.transactionId || undefined,
      instituteName,
      branchLabel,
    };
  };

  // ── Submit handler ─────────────────────────────────────────────────────
  const handleSubmit = async (shouldPrint: boolean) => {
    if (!isValid || submitting) return;
    // A digit too many would record millions against a course with thousands left.
    // Asked, not refused: a client paying ahead is real.
    const chosen = enrolledOptions.find(option => option.cid === d.courseId);
    // A carnet or a book names «الكورس المرتبط» without paying for it, so it is
    // never «over the remaining» on that course (8 Oct 2026).
    const left = d.paymentType === 'course' && chosen && _effPx > 0 ? Math.max(0, _effPx - chosen.paid) : null;
    // A pound difference under 200 is a transfer's leftover, not the client's credit (13 Dec 2026, the owner — api/lib/smallLeftover.js): nothing to ask.
    const leftover = left !== null && d.currency === 'EGP' && _amtPaid - left < SMALL_LEFTOVER_EGP;
    if (!upgrading && left !== null && _amtPaid > left && !leftover && !await confirmDialog({
      title: 'المبلغ أكبر من المتبقي',
      message: `${_amtPaid.toLocaleString('ar-EG-u-nu-latn')} ${d.currency} أكبر من المتبقي على «${chosen?.label}» (${left.toLocaleString('ar-EG-u-nu-latn')}). الزيادة (${(_amtPaid - left).toLocaleString('ar-EG-u-nu-latn')} ${d.currency}) هتتسجل رصيد للعميل. تسجّلها؟`,
      confirmLabel: 'سجّلها',
    })) return;
    setSubmitting(true);
    setSubmitError('');
    forgetReceipts();
    // The receipt carries the branch's number once the save has been answered with it.
    const finishWith = (payload: PrintData | null) => {
      const receiptNo = takeReceiptLabel();
      const incomeNo = takeIncomeLabel();
      if (payload) setPrintData({ ...payload, ...(receiptNo ? { receiptNo } : {}), ...(incomeNo ? { incomeNo } : {}) });
      else onClose();
    };
    try {
      const printPayload = shouldPrint ? buildPrintData() : null;
      // The handler records exactly the price shown here. It recomputed a
      // discount from the catalogue while this dialog applied it to the agreed
      // price, and a booking with no change typed was recorded at list price
      // over the client's own. An instalment carries a price only when the desk
      // changed it; otherwise the server uses the one agreed.
      const changedPrice = _customExp > 0 || _discPct > 0;
      const shownPrice = _effPx > 0 ? String(_effPx) : d.customExpected;
      if (asksWhoBroughtIt) attributeNextPayment(broughtBy);
      attachPhotosToNextPayment({
        personal: photoNeed.personal ? photos.personal : undefined,
        id: photoNeed.id ? photos.id : undefined,
        qualification: photoNeed.qualification ? photos.qualification : undefined,
        transfer: transferProof || undefined,
      });
      if (upgrading && upgradeFrom) {
        // The course becomes part of the track first, its money with it; the
        // payment is then an instalment on the track, at the price set here.
        await mysqlAdmin.adminPost(`/admin/subscribers/${encodeURIComponent(subject.id)}/course-upgrade`, {
          item: upgradeFrom, toItem: d.courseId, price: changedPrice ? Number(shownPrice) : null,
        });
        await onSubmit(withReason({ ...d, bookingType: 'installment', customExpected: '' }), shouldPrint);
        finishWith(printPayload);
        return;
      }
      if (tierBooking && tierPx != null) {
        // The catalogue's figure for the chosen tier; the server checks it against its own.
        await onSubmit(withReason({
          ...d,
          // The price the client already holds for this course, else the branch's: the server holds the same figure and refuses any other.
          // A price the manager typed (or took from the site's two) is sent as it is: the tier's figure used to replace it, so «سعر مختلف» was recorded at the branch price.
          customExpected: String(_clientPx > 0 ? _clientPx : _agreedPx > 0 ? _agreedPx : tierPx),
          discountPct: '',
          extraItems: (d.extraItems || []).map(item => {
            const price = extraTierPrice(item);
            return price == null ? item : { ...item, customExpected: String(price), discountPct: '' };
          }),
        }), shouldPrint);
        finishWith(printPayload);
        return;
      }
      await onSubmit(withReason({
        ...d,
        customExpected: d.bookingType === 'installment'
          ? (changedPrice ? shownPrice : '')
          : (changedPrice || (_effPx > 0 && _effPx !== _sysPx) ? shownPrice : d.customExpected),
        // A price typed or a discount chosen is a change of the client's price on purpose; the server takes it only so, from an account that may set one.
        customPriceOn: canSetPrice && changedPrice,
      }), shouldPrint);
      finishWith(printPayload);
    } catch (error) {
      setSubmitError(arabicReason(error, 'تعذر حفظ الدفعة'));
      // «السعر اتغير، افتح من جديد»: the figures on screen were old — ask for them again.
      refetchMoney();
    } finally {
      // Never carried to a later payment, whatever happened to this one.
      attributeNextPayment(null);
      attachPhotosToNextPayment(null);
      setSubmitting(false);
    }
  };

  // ── Main modal render ──────────────────────────────────────────────────
  const isCourse = d.paymentType === 'course';
  const isCert = d.paymentType === 'certificate';
  const isConsultation = d.paymentType === 'consultation';
  const isBookOrCarneh = d.paymentType === 'book' || d.paymentType === 'carneh';
  const extraOptions = d.paymentType === 'carneh' ? extraItems.carnets : d.paymentType === 'book' ? extraItems.books : [];

  return {
    nameLocked, mode, subject, draft, setDraft, onSubmit, onClose, requirePaymentApproval, lockPrice, branchOptions, instituteName, subjectOptions, subjectSearch, onSubjectChange, branchLabel, courses, bundles, content, authUser, isAdmin, staffMembers, daqqiRounds, currentStaff, canSetPrice, certCatalog, extraItems, printData, setPrintData, submitting, setSubmitting, submitError, setSubmitError, driveOn, photos, setPhotos, photoOnFile, setPhotoOnFile, photoBusy, setPhotoBusy, photoError, setPhotoError, transferProof, setTransferProof, transferBusy, transferError, pickTransferProof, ownEmail, asksWhoBroughtIt, broughtBy, setBroughtBy, upgradeFrom, setUpgradeFrom, d, set, catalogPricing, setCatalogPricing, pricingError, setPricingError, housingOpen, setHousingOpen, tracksOnly, setTracksOnly, bookingRounds, setBookingRounds, personName, phoneNow, setPhoneNow, phone2Now, setPhone2Now, personPhone, personPhone2, sysPrice, courseLabel, tierBooking, itemPricing, tierOptions, chosenTier, tierPct, tierPx, bookingBranch, housesClients, storeHasRounds, housingRounds, canHouse, housingRound, chooseTier, extraTierPrice, pickCourse, _sysPx, _agreedPx, _basePx, _customExp, _discPct, _clientPx, _effPx, _hasDiscount, _amtPaid, noteField, _extraTotal, _grandTotal, _remaining, moneyFor, enrolledOptions, heldCids, tracksHolding, retakeOpen, setRetakeOpen, retakeOptions, canRetake, upgradeCandidates, upgrading, upgradeSource, payTotalExpected, payTotalPaid, payRemaining, certRequests, certBasePrice, paymentMethods, hasIdentity, subjectChosen, tierProblem, egyptianId, identityProblem, certificatesTyped, certificateDetailsProblem, extraCertificate, photoNeed, photoMissing, pickPhoto, isValid, blockReason, confirmsOnEntry, referenceMissing, sitePrice, belowOfficial, priceReasonMissing, buildPrintData, handleSubmit, isCourse, isCert, isConsultation, isBookOrCarneh, extraOptions,
  };
}

export type PaymentModalModel = ReturnType<typeof usePaymentModalModel>;
