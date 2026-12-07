// The institute's own figures — how many graduates, how many years, countries, programmes, experts, the rating — in ONE place each, read by every page of the
// site and the panel (7 Dec 2026, the owner: «لما بحاول اعدل ارقام الشركة يعني كام خريج والشركة خبرتها كام سنه في حاجات استاتيك مش بتتغير … مصدر واحد لكل البيانات»).
//
// Each figure is one content key (institute.*), edited once in «المحتوى ← أرقام المعهد». Before that screen saved them, the same figure was typed in up to five keys
// (home.stats.graduates «35K», home.hero.trustCount «+35,000», about.stats.graduates «35K+», joinus.stats.students …) and in source («12,000+ خريج» on the About header,
// «أكثر من 10,000 طالب», the About page's search description): the old keys are read only while the new one is empty, the largest of them winning.
//
// A text the owner writes can carry the figures as words in braces — {الخريجين} {السنين} {سنة_التأسيس} {الدول} {البرامج} {الخبراء} — and shows the figure of the day.

type Content = Record<string, string | undefined>;

export type InstituteFigures = {
  graduates: number; years: number; foundedYear: number; countries: number; programs: number; experts: number; rating: string;
  /** «35,000» */ graduatesLong: string;
  /** «35K» */ graduatesShort: string;
};

export const FIGURE_KEYS = Object.freeze({
  graduates: 'institute.graduates', years: 'institute.years', countries: 'institute.countries', programs: 'institute.programs', experts: 'institute.experts', rating: 'home.stats.rating',
});
// The keys the same figure was typed in before; read only while FIGURE_KEYS' own is empty.
const OLD_KEYS: Record<'graduates' | 'years' | 'countries' | 'programs' | 'experts', string[]> = {
  graduates: ['home.stats.graduates', 'home.hero.trustCount', 'about.stats.graduates', 'joinus.stats.students'],
  years: ['about.stats.years'],
  countries: ['about.stats.countries', 'joinus.stats.countries'],
  programs: ['home.stats.programs', 'about.stats.programs', 'joinus.stats.programs'],
  experts: ['home.stats.experts'],
};
// The owner's figures of 7 Dec 2026: 12 years, more than 25,000 graduates, more than 20 lecturers.
const DEFAULTS = { graduates: 25000, years: 12, countries: 15, programs: 50, experts: 20, rating: '4.9' };

/** «35K», «+35,000», «35 ألف», «٣٥٠٠٠» → 35000; nothing readable → NaN. */
export function figureNumber(value: unknown): number {
  const text = String(value ?? '').replace(/[٠-٩]/g, d => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace(/[,،\s+]/g, '');
  const match = /^(\d+(?:\.\d+)?)(k|K|ألف|الف)?$/.exec(text);
  if (!match) return Number.NaN;
  return Math.round(Number(match[1]) * (match[2] ? 1000 : 1));
}

function read(content: Content, name: keyof typeof OLD_KEYS): number {
  const own = figureNumber(content[FIGURE_KEYS[name]]);
  if (Number.isFinite(own) && own > 0) return own;
  const old = OLD_KEYS[name].map(key => figureNumber(content[key])).filter(value => Number.isFinite(value) && value > 0);
  return old.length ? Math.max(...old) : DEFAULTS[name];
}

const latin = (value: number) => value.toLocaleString('ar-EG-u-nu-latn');

export function instituteFigures(content: Content, now: Date = new Date()): InstituteFigures {
  const graduates = read(content, 'graduates');
  const years = read(content, 'years');
  return {
    graduates, years, foundedYear: now.getFullYear() - years,
    countries: read(content, 'countries'), programs: read(content, 'programs'), experts: read(content, 'experts'),
    rating: String(content[FIGURE_KEYS.rating] || DEFAULTS.rating),
    graduatesLong: latin(graduates),
    graduatesShort: graduates >= 1000 ? `${Math.round(graduates / 100) / 10}K`.replace('.0K', 'K') : latin(graduates),
  };
}

/** A text with the figures as words in braces, filled with today's figures. */
export function fillFigures(text: string, figures: InstituteFigures): string {
  const words: Record<string, string> = {
    'الخريجين': figures.graduatesLong, 'السنين': String(figures.years), 'سنة_التأسيس': String(figures.foundedYear),
    'الدول': String(figures.countries), 'البرامج': String(figures.programs), 'الخبراء': String(figures.experts),
  };
  return String(text || '').replace(/\{([^{}]+)\}/g, (whole, word: string) => words[word.trim()] ?? whole);
}
