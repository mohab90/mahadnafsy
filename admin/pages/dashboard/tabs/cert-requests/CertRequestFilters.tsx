// The certificates desk's filter row: search, type, status (with the server's counts), branch, owner, collection party, and «مسح».
import { Search, X } from 'lucide-react';
import { paymentMethodLabel } from '../../../../../shared/paymentMethods';
import { MultiSelectDropdown } from '../leads/LeadInputs';
import { branchName, filterOfTypes, hasActiveFilters, STATUS_FILTERS, typesOfFilter, type CertStatus, type PayState } from './certRequestModel';

// «صغر كل الفلاتر تكون علي صف واحد».
const select = 'border border-gray-300 rounded-lg px-2 py-1.5 text-xs max-w-[150px] focus:outline-none focus:ring-2 focus:ring-primary-400';

type Props = {
  search: string; onSearch: (value: string) => void;
  /** 'all', or several type keys joined with commas (certRequestModel.ts typesOfFilter); typeCounts are the server's, per lower-case key. */
  type: string; onType: (value: string) => void; types: Array<{ key: string; label: string }>; typeCounts?: Record<string, number>;
  status: string; onStatus: (value: string) => void; everything: number; countOf: (match: CertStatus[], payState?: PayState) => number;
  branch: string; onBranch: (value: string) => void; branches: string[];
  owner: string; onOwner: (value: string) => void; owners: string[];
  party: string; onParty: (value: string) => void; parties: string[];
  onClear: () => void;
};

export function CertRequestFilters(p: Props) {
  const hasFilters = hasActiveFilters(p);
  return (
    <div className="flex flex-wrap items-center gap-1.5 lg:flex-nowrap">
      <div className="relative min-w-[170px] flex-1">
        <Search size={13} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-400 pointer-events-none" />
        <input value={p.search} onChange={e => p.onSearch(e.target.value)} placeholder="اسم، تليفون، كود، كورس…"
          className="w-full border border-gray-300 rounded-lg pr-7 pl-2 py-1.5 text-xs focus:outline-none focus:ring-2 focus:ring-primary-400" />
      </div>
      <div data-testid="cert-type-filter">
        <MultiSelectDropdown compact label="كل أنواع الشهادات" selected={new Set(typesOfFilter(p.type))} onChange={chosen => p.onType(filterOfTypes(chosen))}
          options={p.types.map(({ key, label }) => ({ value: key, label: `${label} (${(p.typeCounts?.[key.toLowerCase()] ?? 0).toLocaleString('ar-EG-u-nu-latn')})` }))} />
      </div>
      <select value={p.status} onChange={e => p.onStatus(e.target.value)} className={select} aria-label="الحالة">
        <option value="all">كل الحالات ({p.everything})</option>
        {STATUS_FILTERS.map(item => <option key={item.key} value={item.key}>{item.label} ({p.countOf(item.match, item.payState)})</option>)}
      </select>
      <select value={p.branch} onChange={e => p.onBranch(e.target.value)} className={select} aria-label="الفرع">
        <option value="">كل الفروع</option>
        {p.branches.map(branch => <option key={branch} value={branch}>{branchName(branch)}</option>)}
      </select>
      <select value={p.owner} onChange={e => p.onOwner(e.target.value)} className={select} aria-label="المسئول">
        <option value="">كل المسئولين</option>
        {p.owners.map(owner => <option key={owner} value={owner}>{owner}</option>)}
      </select>
      <select value={p.party} onChange={e => p.onParty(e.target.value)} className={select} aria-label="جهة التحصيل">
        <option value="">كل جهات التحصيل</option>
        {p.parties.map(party => <option key={party} value={party}>{paymentMethodLabel(party)}</option>)}
      </select>
      {hasFilters && (
        <button onClick={p.onClear} className="text-[11px] font-bold px-2 py-1.5 rounded-lg bg-gray-100 text-gray-600 flex items-center gap-1 whitespace-nowrap">
          <X size={11} /> مسح
        </button>
      )}
    </div>
  );
}
