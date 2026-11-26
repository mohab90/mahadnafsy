/**
 * How a customer says which way they paid — one vocabulary, one source.
 *
 * There were three, and none of them was the setting an admin actually edits:
 *
 *   • /checkout wrote free Arabic text — 'انستا باي', 'فودافون كاش', 'تحويل بنكي'
 *   • /my-account wrote codes — 'instapay', 'bank_transfer', 'vodafone_cash'
 *   • the admin's «طرق الدفع اليدوي المتاحة للعميل» wrote codes into
 *     payment_gateway.manual.supported_methods, which no customer screen read
 *
 * So both lists were hardcoded, ticking a channel off in the settings changed
 * nothing a customer saw, and the same channel reached payment_proofs under two
 * different spellings. The customer's own «حسب الوسيلة» summary then grouped on
 * the raw value and showed the bare token `instapay` next to «انستا باي» as if
 * they were two different things.
 *
 * The wire value is now always the code. Arabic is a label, applied at render.
 */

/** The codes the manual-payment integration understands. */
export const PAYMENT_METHOD_CODES = ['cash', 'instapay', 'bank_transfer', 'vodafone_cash'] as const;
export type PaymentMethodCode = typeof PAYMENT_METHOD_CODES[number];

/**
 * Shown when the gateway settings have never been touched. An empty stored list
 * means "nobody has configured this yet", not "this institute refuses
 * transfers" — and transfers are how most of its money arrives, so the empty
 * case must not leave a customer with no way to say how they paid.
 */
export const DEFAULT_PAYMENT_METHODS: PaymentMethodCode[] = ['instapay', 'bank_transfer', 'vodafone_cash'];

const LABELS: Record<string, string> = {
  cash: 'نقدي',
  instapay: 'انستا باي',
  bank_transfer: 'تحويل بنكي',
  vodafone_cash: 'فودافون كاش',
  same_as_payment: 'إرجاع على نفس وسيلة الدفع',
  // Not offered as choices any more, but rows carrying them already exist.
  // The two extra wallets are boxes the institute collects into — «اورانج كاش
  // 7720», «وي باي 7720» — and without a rail behind them the customer's own
  // page could only say «غير محدد» for the nine payments that went there.
  // Spelled the way the desk writes them, so naming a box after the bare rail
  // does not rename it on screen.
  orange_cash: 'اورانج كاش',
  we_pay: 'وي باي',
  fawry: 'فوري',
  other: 'أخرى',
  card: 'بطاقة بنكية',
  wallet: 'محفظة إلكترونية',
  online_paymob: 'دفع إلكتروني',
  // Not a rail a customer picks: the desk entered the payment by hand.
  manual: 'يدوي',
};

/**
 * Every spelling either screen has ever written, mapped to its code.
 *
 * Historic rows are not rewritten — a payment record is evidence of what
 * happened and gets read far more often than it gets migrated — so the two old
 * vocabularies have to keep resolving on the way out.
 */
const ALIASES: Record<string, string> = {
  'انستا باي': 'instapay',
  'انستاباي': 'instapay',
  'إنستا باي': 'instapay',
  'إنستاباي': 'instapay',
  'فودافون كاش': 'vodafone_cash',
  'فودافون': 'vodafone_cash',
  'تحويل بنكي': 'bank_transfer',
  'تحويل': 'bank_transfer',
  'حوالة بنكية': 'bank_transfer',
  'نقدي': 'cash',
  'كاش': 'cash',
  'اخرى': 'other',
  'أخرى': 'other',
  'فوري': 'fawry',
  banktransfer: 'bank_transfer',
  'bank-transfer': 'bank_transfer',
  vodafonecash: 'vodafone_cash',
  'vodafone-cash': 'vodafone_cash',
  bank: 'bank_transfer',
  // What most of the orders table holds, in upper case.
  transfer: 'bank_transfer',
  // تحويل عميل أونلاين → استرداد wrote these two, and neither resolved: a
  // refund recorded there read back as the bare token 'vodafone'.
  vodafone: 'vodafone_cash',
  // The gateway names itself in orders.payment_method.
  paymob: 'online_paymob',
  'اورانج كاش': 'orange_cash',
  'اورنج كاش': 'orange_cash',
  'وي باي': 'we_pay',
  'وي كاش': 'we_pay',
  'محفظة إلكترونية': 'wallet',
  'محفظة': 'wallet',
};

/**
 * A refund goes back by one of the same rails, or by whichever one it arrived
 * on — which the desk records rather than looks up.
 *
 * Two screens used to offer this and they disagreed: «استرداد» on the online
 * client wrote codes ('bank', 'vodafone'), the financial tab's refund dialog
 * wrote Arabic labels («تحويل بنكي»), and the inbox printed whichever it found
 * raw. The same rail therefore appeared under two names depending on who
 * recorded it.
 */
const SAME_AS_PAYMENT = 'same_as_payment';

/**
 * A box money is counted into rather than transferred to («نقدي», «خزنة
 * الدقي», «كاش») — it has no operation number. «فودافون كاش» is a wallet.
 * The server's rule is api/lib/incomingTransfers.js isCashMethod.
 */
// A box that names a transfer, a wallet, a card or a gateway is that, whatever else it says («خزنة الدقي - انستا باي» is InstaPay).
const NOT_CASH = /انستا|instapay|insta pay|فود|فدافون|vodafone|اورانج|أورانج|orange|اتصالات|etisalat|وي باي|we ?pay|محفظ|wallet|بنك|bank|تحويل|transfer|فيزا|visa|بطاق|card|ماستر|master|فوري|fawry|paymob|باي ?موب|اونلاين|أونلاين|online/i;
export const isCashBox = (box?: string | null): boolean => {
  const text = String(box || '');
  return !NOT_CASH.test(text) && (/نقد|خزن/.test(text) || /^\s*(cash|كاش)\s*$/i.test(text));
};
/** «فيزا الدقي»: the card machine at the Dokki desk. The server's rule is api/lib/paymentChannels.js isDokkiVisa. */
export const isDokkiVisa = (box?: string | null): boolean =>
  /فيزا|visa|بطاق|card|ماكين|\bpos\b/i.test(String(box || '')) && /دقي|daqqi|dokki/i.test(String(box || ''));
/**
 * The boxes a branch manager records a payment into (25 Nov 2026: «خزنة الإداري» is a box of its own and not Dokki's): her branch's cash and visa, and the Vodafone Cash and
 * InstaPay boxes. The server's rule is api/lib/branchBooks.js assertBranchPaymentBox (a «خزنة …» is the desk's cash only when it names nothing but the desk).
 */
const DESK_CASH_WORD = /^(ال)?(خزنه|خزنة|خزينه|خزينة|دقي|دقى|فرع|كاش|cash|نقدي|نقدى|نقدا|نقداً|نقد|نقديه|نقدية)$/i;
const isDeskCash = (box: string): boolean => !NOT_CASH.test(box)
  && (/^\s*(cash|كاش)\s*$/i.test(box) || (/نقد|خزن/.test(box) && box.split(/[\s\-–—:،,/()]+/).filter(Boolean).every(word => DESK_CASH_WORD.test(word))));
export const isBranchManagerBox = (branch: 'DAQQI' | 'TAGAMOA', box?: string | null): boolean => {
  const text = String(box || '').trim();
  if (!text) return false;
  if (/فود|فدافون|vodafone|انستا|instapay|insta pay/i.test(text)) return true;
  if (branch === 'TAGAMOA') return /التجمع/.test(text) && !/بنك|bank|تحويل|transfer|محفظ|wallet/i.test(text);
  return isDokkiVisa(text) || isDeskCash(text);
};
/**
 * A transfer, a wallet (Vodafone Cash, Orange, WE…) or InstaPay is entered with its operation number — the number is what stops one transfer being recorded twice.
 * Cash is counted, a card or an online payment has its provider's own reference. The server's rule is api/lib/transactionReference.js referenceRequiredFor.
 */
export const needsOperationNumber = (box?: string | null): boolean =>
  String(box || '').trim() !== '' && !isCashBox(box) && !/أونلاين|اونلاين|بطاق|card|paymob|online/i.test(String(box));
export const REFUND_METHOD_CODES = [...PAYMENT_METHOD_CODES, SAME_AS_PAYMENT] as const;

/**
 * The code for a stored value, or '' when it is something else entirely — the
 * institute's own cash boxes («خزنة الفرع») are free text an admin types, and
 * forcing those into this vocabulary would rename them on screen.
 */
export function normalizePaymentMethod(raw?: string | null): string {
  const value = String(raw || '').trim();
  if (!value) return '';
  const lower = value.toLowerCase().replace(/\s+/g, ' ');
  if ((PAYMENT_METHOD_CODES as readonly string[]).includes(lower)) return lower;
  if (LABELS[lower]) return lower;
  return ALIASES[value] || ALIASES[lower] || '';
}

/**
 * What the desk should read: the box, exactly as it was saved.
 *
 * «وسيلة الدفع» is the institute's cash box — «خزنة الدقي», «فودافون كاش
 * 2020», «كاش» — typed by an admin in الإعدادات. Renaming one on screen is
 * wrong, and this used to do it: «كاش» resolved through the alias table to
 * 'cash' and came back «نقدي», so a box the desk had named appeared under a
 * name nobody chose.
 *
 * The two are told apart by script, which is what actually separates them
 * here: the desk types Arabic, and every code this system writes — 'cash',
 * 'TRANSFER', 'online_paymob', 'paymob' — is ASCII. So Arabic is returned
 * untouched and only a code is looked up.
 */
const HAS_ARABIC = /[\u0600-\u06FF]/;

export function paymentMethodLabel(raw?: string | null): string {
  const value = String(raw || '').trim();
  if (!value) return '';
  if (HAS_ARABIC.test(value)) return value;
  const code = normalizePaymentMethod(value);
  return (code && LABELS[code]) || LABELS[value.toLowerCase()] || value;
}

/**
 * What a *customer* should be told their payment method was.
 *
 * A stored value is the institute's cash box, not a rail: «فودافون كاش 2020»,
 * «اورانج كاش 7720», «خزنة الدقي», «احمد السعودية». Those are internal — the
 * account tail is the institute's, and one of them is a person's name — and
 * the student's own payments page was printing them verbatim, in a table
 * column and in its «حسب الوسيلة» summary.
 *
 * So: resolve the box to the rail it is an account of, and say only that. A
 * box that resolves to nothing is «غير محدد» rather than its own name, because
 * an unrecognised box is exactly the case where the name is most likely to be
 * a person or a branch safe.
 *
 * The desk's own screens keep calling paymentMethodLabel, which preserves the
 * box in full — that is the difference the two functions exist for.
 */
export function customerPaymentMethodLabel(raw?: string | null): string {
  const value = String(raw || '').trim();
  if (!value) return '';

  const direct = normalizePaymentMethod(value);
  if (direct) return LABELS[direct] || '';

  // «فودافون كاش 2020» is a Vodafone Cash account. The rail is the prefix.
  const lower = value.toLowerCase().replace(/\s+/g, ' ');
  for (const [spelling, code] of Object.entries(ALIASES)) {
    const prefix = spelling.toLowerCase();
    if (prefix.length >= 4 && lower.startsWith(prefix)) return LABELS[code] || '';
  }
  // «خزنة الدقي», «خزنة الفرع» — a desk till. Money reaches one of those in a
  // hand, so the rail is cash, and saying so beats «غير محدد» to someone who
  // remembers walking in and paying.
  if (lower.startsWith('خزنة')) return LABELS.cash;

  return '';
}

/** Keeps only codes this build knows, in the order the settings list them. */
export function sanitizePaymentMethods(list?: unknown): PaymentMethodCode[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: PaymentMethodCode[] = [];
  for (const entry of list) {
    const code = normalizePaymentMethod(String(entry));
    if (!code || seen.has(code)) continue;
    if (!(PAYMENT_METHOD_CODES as readonly string[]).includes(code)) continue;
    seen.add(code);
    out.push(code as PaymentMethodCode);
  }
  return out;
}
