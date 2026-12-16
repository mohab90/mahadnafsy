var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// ../../../../tmp-claude/lead-table-xLPOYz/entry.ts
var entry_exports = {};
__export(entry_exports, {
  setStaleDays: () => setStaleDays,
  useLeadEffectiveRecords: () => useLeadEffectiveRecords,
  useLeadFilteringData: () => useLeadFilteringData
});
module.exports = __toCommonJS(entry_exports);

// ../../../../tmp-claude/lead-table-xLPOYz/react.js
var useMemo = (fn) => fn();
var useCallback = (fn) => fn;

// ../shared/cairoDate.ts
var CAIRO_TIME_ZONE = "Africa/Cairo";
function cairoDateOnly(value) {
  const date = value === void 0 ? /* @__PURE__ */ new Date() : new Date(value);
  if (Number.isNaN(date.getTime())) return "";
  return cairoParts(date).date;
}
function cairoDaysAgo(days, from) {
  const today = cairoDateOnly(from);
  if (!today) return "";
  const [year, month, day] = today.split("-").map(Number);
  const shifted = new Date(Date.UTC(year, month - 1, day - days));
  return shifted.toISOString().slice(0, 10);
}
function cairoDaysAhead(days, from) {
  return cairoDaysAgo(-days, from);
}
var NAIVE_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/;
function toInstant(value) {
  if (value instanceof Date || typeof value === "number") return new Date(value);
  const raw = String(value).trim();
  const naive = raw.match(NAIVE_DATE_TIME);
  if (naive) {
    const [, y, mo, d, h, mi, s] = naive;
    return new Date(Date.UTC(+y, +mo - 1, +d, +h, +mi, s ? +s : 0));
  }
  return new Date(raw);
}
var offsetFormat;
var offsetByHour = /* @__PURE__ */ new Map();
function cairoOffsetMs(instant) {
  const hour = Math.floor(instant / 36e5) * 36e5;
  let offset = offsetByHour.get(hour);
  if (offset === void 0) {
    offsetFormat ??= new Intl.DateTimeFormat("en-US", {
      timeZone: CAIRO_TIME_ZONE,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23"
    });
    const parts = offsetFormat.formatToParts(new Date(hour));
    const get = (type) => Number(parts.find((part) => part.type === type)?.value);
    offset = Date.UTC(get("year"), get("month") - 1, get("day"), get("hour"), get("minute")) - hour;
    offsetByHour.set(hour, offset);
  }
  return offset;
}
function cairoParts(date) {
  const wall = new Date(date.getTime() + cairoOffsetMs(date.getTime())).toISOString();
  return { date: wall.slice(0, 10), time: wall.slice(11, 16) };
}
function cairoDateTime(value) {
  if (value === void 0 || value === null || value === "") return "";
  const instant = toInstant(value);
  if (Number.isNaN(instant.getTime())) return typeof value === "string" ? value : "";
  const { date, time } = cairoParts(instant);
  return `${date} ${time}`;
}
function cairoDay(value) {
  return cairoDateTime(value).slice(0, 10);
}

// ../admin/pages/dashboard/tabs/crmConstants.ts
var DEFAULT_SOURCES = [
  "\u0648\u0627\u062A\u0633\u0627\u0628",
  "\u0641\u064A\u0633\u0628\u0648\u0643",
  "\u0625\u0646\u0633\u062A\u063A\u0631\u0627\u0645",
  "\u062A\u0648\u0635\u064A\u0629",
  "\u0627\u0644\u0645\u0648\u0642\u0639",
  "\u0634\u0627\u062A \u0627\u0644\u0640AI",
  "\u062C\u0648\u062C\u0644",
  "\u062A\u0633\u062C\u064A\u0644 \u062F\u062E\u0648\u0644",
  "Google Sheet",
  "\u0623\u062E\u0631\u0649"
];
var ONLINE_EXCLUDED_SOURCES = ["\u0623\u0648\u0646\u0644\u0627\u064A\u0646 2025", "\u062A\u062D\u0648\u064A\u0644 \u0645\u0646 \u0639\u0645\u0644\u0627\u0621 \u0627\u0644\u0623\u0648\u0646\u0644\u0627\u064A\u0646"];
var isOnlineSource = (src) => !!src && ONLINE_EXCLUDED_SOURCES.includes(src);

// ../shared/leadSources.ts
var WORDS = [
  [/\b(?:face ?book|fb|meta)\b|فيس ?بوك|فيسبوك|فيس/g, "facebook"],
  [/\b(?:insta(?:gram)?|ig)\b|انستا?غرام|انستجرام|انستا/g, "instagram"],
  [/\b(?:whats ?app|wa)\b|واتس ?اب|واتساب|واتس/g, "whatsapp"],
  [/\b(?:google|gmail)\b|جوجل|قوقل|غوغل/g, "google"],
  [/\b(?:tik ?tok)\b|تيك ?توك/g, "tiktok"],
  [/\b(?:website|web ?site|site|web)\b|الموقع|موقع/g, "website"],
  [/\b(?:leads?)\b|ليدز|ليد/g, "leads"],
  [/\b(?:ads?|advert\w*)\b|اعلانات|اعلان/g, "ads"]
];
var latin = (value) => value.replace(/[٠-٩]/g, (d) => String("\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669".indexOf(d))).replace(/[۰-۹]/g, (d) => String("\u06F0\u06F1\u06F2\u06F3\u06F4\u06F5\u06F6\u06F7\u06F8\u06F9".indexOf(d)));
function sourceKey(raw) {
  let text = latin(String(raw ?? "")).replace(/[‎‏‪-‮]/g, "").replace(/[إأآ]/g, "\u0627").replace(/ى/g, "\u064A").replace(/ة/g, "\u0647").replace(/[ً-ٟـ]/g, "").toLowerCase();
  text = text.replace(/[^\p{L}\p{N}]+/gu, " ").replace(/\s+/g, " ").trim();
  for (const [pattern, word] of WORDS) text = text.replace(pattern, word);
  const seen = /* @__PURE__ */ new Set();
  return text.split(" ").filter((word) => word && !seen.has(word) && seen.add(word)).join(" ");
}

// ../shared/leadStatuses.ts
var TERMINAL_LEAD_STATUSES = /* @__PURE__ */ new Set([
  "converted",
  "lost",
  "won",
  "closed",
  "not_interested",
  "not_interested_hidden",
  "wrong_number",
  "unqualified",
  "disqualified",
  "archived"
]);
var norm = (status) => String(status ?? "").trim().toLowerCase();
var isOpenLeadStatus = (status) => !TERMINAL_LEAD_STATUSES.has(norm(status));

// ../admin/pages/dashboard/tabs/leadUtils.ts
var DEFAULT_STALE_DAYS = [7, 15, 30, 90];
var staleDays = [...DEFAULT_STALE_DAYS];
function setStaleDays(days) {
  const parsed = (Array.isArray(days) ? days : String(days ?? "").split(",")).map((value) => Math.floor(Number(value))).filter((value) => Number.isFinite(value) && value > 0);
  const ascending = parsed.length === 4 && parsed.every((d, i) => i === 0 || d > parsed[i - 1]);
  staleDays = ascending ? parsed : [...DEFAULT_STALE_DAYS];
  rebuildTiers();
}
function getRottenLevel(lead) {
  if (!isOpenLeadStatus(lead.status)) return 0;
  const comms = lead.communications || [];
  const lastComm = comms.length ? [...comms].sort((a, b) => b.date.localeCompare(a.date))[0] : null;
  const refDate = lastComm ? cairoDay(lastComm.date) : lead.createdAt ? cairoDay(lead.createdAt) : null;
  if (!refDate) return 0;
  const days = Math.round((Date.parse(cairoDay(Date.now())) - Date.parse(refDate)) / 864e5);
  for (let tier = staleDays.length; tier >= 1; tier--) {
    if (days >= staleDays[tier - 1]) return tier;
  }
  return 0;
}
var TIER_STYLES = [
  { bar: "", badge: "", row: "" },
  { bar: "bg-yellow-400", badge: "bg-yellow-100 text-yellow-800 border-yellow-300", row: "border-r-[3px] border-r-yellow-400" },
  { bar: "bg-orange-500", badge: "bg-orange-100 text-orange-800 border-orange-300", row: "border-r-[3px] border-r-orange-500" },
  { bar: "bg-red-500", badge: "bg-red-100 text-red-800 border-red-300", row: "border-r-[3px] border-r-red-500" },
  { bar: "bg-red-700", badge: "bg-red-200 text-red-900 border-red-400", row: "border-r-[3px] border-r-red-700" }
];
var ROTTEN_CFG = [];
function rebuildTiers() {
  ROTTEN_CFG.length = 0;
  ROTTEN_CFG.push({ label: "", ...TIER_STYLES[0] });
  staleDays.forEach((day, index) => {
    ROTTEN_CFG.push({ label: `${day} \u064A\u0648\u0645+`, ...TIER_STYLES[index + 1] });
  });
}
rebuildTiers();
function calcLeadScore(lead) {
  let score = 0;
  const statusScore = {
    new: 5,
    contacted: 15,
    interested: 35,
    interested_booking: 35,
    interested_followup: 35,
    postpone_month: 10,
    no_answer: 8,
    no_answer_wa: 8,
    no_answer_nowa: 8,
    wrong_number: 0,
    with_colleague: 10,
    not_interested: 0,
    not_interested_hidden: 0,
    closed: 50,
    converted: 100,
    lost: 0,
    other: 2
  };
  score += statusScore[lead.status] ?? 0;
  const interest = normalizeInterestLevel(lead.interestLevel);
  if (interest === "high") score += 30;
  else if (interest === "medium") score += 15;
  else score += 5;
  score += Math.min((lead.communications?.length || 0) * 5, 25);
  if (lead.nextFollowUpDate) score += 5;
  if ((lead.interestedCourseIds?.length || 0) > 0) score += 10;
  if (isOpenLeadStatus(lead.status)) {
    const now = Date.now();
    const comms = lead.communications ?? [];
    const lastContactMs = comms.length ? Math.max(...comms.map((c) => new Date(cairoDay(c.date) ?? "").getTime()).filter((n) => !isNaN(n))) : NaN;
    if (!isNaN(lastContactMs)) {
      const daysSinceContact = Math.floor((now - lastContactMs) / 864e5);
      if (daysSinceContact > 7) score -= Math.min((daysSinceContact - 7) * 2, 30);
    } else if (lead.createdAt) {
      const daysSinceCreated = Math.floor((now - new Date(lead.createdAt.replace(/\//g, "-").replace(" ", "T")).getTime()) / 864e5);
      if (daysSinceCreated > 14) score -= Math.min((daysSinceCreated - 14) * 1, 20);
    }
  }
  return Math.min(Math.max(score, 0), 100);
}
var PIPELINE_COLS = [
  "new",
  "interested_booking",
  "interested_followup",
  "no_answer_wa",
  "no_answer_nowa",
  "not_interested"
];
var normalizeInterestLevel = (value) => String(value || "").trim().toLowerCase();
var BRANCH_ENUM_LABELS = {
  DAQQI: "\u0627\u0644\u062F\u0642\u064A",
  TAGAMOA: "\u0627\u0644\u062A\u062C\u0645\u0639",
  ONLINE_EGYPT: "\u0623\u0648\u0646\u0644\u0627\u064A\u0646 - \u0645\u0635\u0631",
  ONLINE_SAUDI: "\u0623\u0648\u0646\u0644\u0627\u064A\u0646 - \u0627\u0644\u0633\u0639\u0648\u062F\u064A\u0629",
  ONLINE_ABROAD: "\u0623\u0648\u0646\u0644\u0627\u064A\u0646 - \u062E\u0627\u0631\u062C \u0645\u0635\u0631",
  OTHER: "\u0623\u062E\u0631\u0649"
};
function getLeadBranchRaw(lead) {
  if (lead.branch) return lead.branch;
  if (lead.rawBranch) return lead.rawBranch;
  if (lead.notes) {
    const m = /الفرع:\s*([^|]+)/.exec(lead.notes);
    if (m) return m[1].trim();
  }
  return "";
}

// ../admin/pages/dashboard/tabs/leads/leadBranchUtils.ts
var normBranchId = (value) => String(value || "").trim().toUpperCase().replace(/[-\s]+/g, "_");

// ../admin/lib/clientSearch.ts
var SEARCH_MIN_CHARS = 2;
var LETTER_FOLDS = [
  [/[أإآٱ]/g, "\u0627"],
  [/ى/g, "\u064A"],
  [/ة/g, "\u0647"],
  [/ؤ/g, "\u0648"],
  [/ئ/g, "\u064A"]
];
function foldText(value) {
  let text = String(value ?? "").replace(/[٠-٩]/g, (digit) => String(digit.charCodeAt(0) - 1632)).replace(/[۰-۹]/g, (digit) => String(digit.charCodeAt(0) - 1776)).toLowerCase().replace(/[ً-ْٰـ]/g, "");
  for (const [pattern, letter] of LETTER_FOLDS) text = text.replace(pattern, letter);
  return text.replace(/\s+/g, " ").trim();
}
var digitsOf = (value) => foldText(value).replace(/\D/g, "");
function matchesSearch(query, fields) {
  const q = foldText(query);
  if (q.length < SEARCH_MIN_CHARS) return true;
  if ([fields.name, fields.email, fields.code, ...fields.extra || []].some((value) => foldText(value).includes(q))) return true;
  const digits = q.replace(/\D/g, "");
  if (digits.length < 3 || digits.length !== q.replace(/[\s+\-()]/g, "").length) return false;
  const core = digits.replace(/^0+/, "") || digits;
  return [fields.phone, ...fields.phones || [], fields.nationalId, fields.code].some((value) => {
    const stored = digitsOf(value);
    return Boolean(stored) && (stored.includes(digits) || stored.includes(core));
  });
}

// ../admin/pages/dashboard/tabs/leads/useLeadFilteringData.ts
function useLeadFilteringData({
  effectiveLeads,
  leads,
  salesReps,
  selectedId,
  isSalesOnly,
  assignFilter,
  searchTerm,
  tagFilter,
  sourceFilter,
  courseFilter,
  branchFilter,
  singleStatus,
  showHiddenLeads,
  rottenFilter,
  salesSourceFilter,
  leadsFollowupFilter,
  statusFilter,
  instituteBranches,
  pipelineColumns = PIPELINE_COLS
}) {
  const today = cairoDateOnly();
  const activeLead = selectedId ? leads.find((lead) => lead.id === selectedId) ?? null : null;
  const assignedReps = useMemo(() => salesReps.map((staff) => ({ id: staff.id, name: staff.name })).sort((a, b) => a.name.localeCompare(b.name, "ar")), [salesReps]);
  const matchesFilters = useCallback((lead) => (isSalesOnly || sourceFilter.size === 0 || sourceFilter.has(lead.source || "")) && (isSalesOnly || assignFilter.size === 0 || (() => {
    if (assignFilter.has("__none__")) return !lead.assignedSalesId && !lead.assignedSalesName;
    return assignFilter.has(lead.assignedSalesId || "") || assignFilter.has(lead.assignedCsId || "") || !lead.assignedSalesId && assignFilter.has(lead.assignedSalesName || "");
  })()) && (!tagFilter || (lead.tags || []).includes(tagFilter)) && (courseFilter === null || (courseFilter === "__none__" ? !(lead.interestedCourseIds || []).length : (lead.interestedCourseIds || []).includes(courseFilter))) && (branchFilter === null || (branchFilter === "__none__" ? !getLeadBranchRaw(lead) : (() => {
    const raw = getLeadBranchRaw(lead);
    if (!raw) return false;
    if (raw === branchFilter) return true;
    const normRaw = normBranchId(raw);
    const normFilter = normBranchId(branchFilter);
    if (normRaw === normFilter) return true;
    const filterLabel = instituteBranches.find((branch) => branch.id === branchFilter)?.label || BRANCH_ENUM_LABELS[branchFilter] || BRANCH_ENUM_LABELS[normFilter];
    return !!filterLabel && (raw === filterLabel || normBranchId(raw) === normBranchId(filterLabel));
  })())) && (singleStatus === "" || lead.status === singleStatus) && (!rottenFilter || getRottenLevel(lead) >= 1) && !!(lead.name?.trim() || lead.phone?.trim()) && (!salesSourceFilter || (salesSourceFilter === "__none__" ? !lead.source?.trim() : salesSourceFilter.split("||").includes(lead.source || ""))) && (leadsFollowupFilter === "all" || (() => {
    const todayDate = cairoDateOnly();
    const nextFollowupDate = lead.nextFollowUpDate || "";
    if (leadsFollowupFilter === "no_followup") return !nextFollowupDate;
    if (!nextFollowupDate) return false;
    const past3 = cairoDaysAgo(3);
    const past7 = cairoDaysAgo(7);
    const past30 = cairoDaysAgo(30);
    const next3 = cairoDaysAhead(3);
    const next7 = cairoDaysAhead(7);
    if (leadsFollowupFilter === "today") return nextFollowupDate === todayDate;
    if (leadsFollowupFilter === "overdue") return nextFollowupDate < todayDate;
    if (leadsFollowupFilter === "past3d") return nextFollowupDate >= past3 && nextFollowupDate < todayDate;
    if (leadsFollowupFilter === "past7d") return nextFollowupDate >= past7 && nextFollowupDate < todayDate;
    if (leadsFollowupFilter === "past30d") return nextFollowupDate >= past30 && nextFollowupDate < todayDate;
    if (leadsFollowupFilter === "next3d") return nextFollowupDate > todayDate && nextFollowupDate <= next3;
    if (leadsFollowupFilter === "next7d") return nextFollowupDate > todayDate && nextFollowupDate <= next7;
    return true;
  })()) && // The same search as every other list (lib/clientSearch.ts).
  matchesSearch(searchTerm, { name: lead.name, phone: lead.phone, email: lead.email, code: lead.clientCode, extra: [lead.notes] }), [isSalesOnly, assignFilter, searchTerm, tagFilter, sourceFilter, courseFilter, branchFilter, singleStatus, rottenFilter, salesSourceFilter, leadsFollowupFilter, instituteBranches]);
  const visibleLeads = useMemo(() => effectiveLeads.filter(
    (lead) => (showHiddenLeads ? lead.hidden === true : !lead.hidden) && (isSalesOnly || !isOnlineSource(lead.source)) && // Distributed only. The desk works this table by rep; an undistributed lead
    // has no rep to work it, and its home is the محلي جديد / دولي جديد pool,
    // where the bulk-assign tooling lives. Counting both here made the header
    // read 28,568 — a number that answered no question anyone was asking.
    // A rep sees only their own leads anyway, so this is a no-op for them.
    (isSalesOnly || !!lead.assignedSalesId) && // lead-status-subset: the desk table hides only what moved elsewhere (a sale to the clients, a loss to the archive); api/lib/leadTableFilter.js the same
    !["converted", "lost"].includes((lead.status || "").toLowerCase()) && matchesFilters(lead)
  ), [effectiveLeads, showHiddenLeads, isSalesOnly, matchesFilters]);
  const scoredLeads = useMemo(
    () => [...visibleLeads].sort((a, b) => (b.createdAt || "").localeCompare(a.createdAt || "")).map((lead) => ({ ...lead, _score: calcLeadScore(lead) })),
    [visibleLeads]
  );
  const activeStatusCols = useMemo(() => {
    const alwaysOn = ["new", "interested_booking", "interested_followup", "no_answer_wa", "no_answer_nowa", "not_interested"];
    const inUse = new Set(visibleLeads.map((lead) => lead.status));
    const baseCols = pipelineColumns.filter((status) => alwaysOn.includes(status) || inUse.has(status));
    return statusFilter.size === 0 ? baseCols : baseCols.filter((status) => statusFilter.has(status));
  }, [visibleLeads, statusFilter, pipelineColumns]);
  const overdueLeads = useMemo(
    () => leads.filter((lead) => !lead.hidden && lead.nextFollowUpDate && lead.nextFollowUpDate <= today && isOpenLeadStatus(lead.status)).sort((a, b) => (a.nextFollowUpDate || "").localeCompare(b.nextFollowUpDate || "")),
    [leads, today]
  );
  const sourceOptions = useMemo(() => {
    const fromLeads = effectiveLeads.map((lead) => lead.source).filter(Boolean);
    const seen = /* @__PURE__ */ new Set();
    return [...DEFAULT_SOURCES, ...fromLeads].filter((source) => {
      const key = sourceKey(source);
      return key && !seen.has(key) && seen.add(key);
    });
  }, [effectiveLeads]);
  return { activeLead, assignedReps, visibleLeads, scoredLeads, activeStatusCols, overdueLeads, sourceOptions, today, matchesFilters };
}

// ../admin/pages/dashboard/tabs/leads/leadSourceGroups.ts
var ARCHIVE_SOURCE_PREFIXES = ["\u0645\u062D\u0644\u064A \u0642\u062F\u064A\u0645", "\u062F\u0648\u0644\u064A \u0642\u062F\u064A\u0645", "\u0627\u0633\u062A\u064A\u0631\u0627\u062F"];
var isArchiveSource = (source) => {
  const value = String(source || "").trim();
  return ARCHIVE_SOURCE_PREFIXES.some((prefix) => value.startsWith(prefix));
};

// ../admin/pages/dashboard/tabs/leads/useLeadEffectiveRecords.ts
function useLeadEffectiveRecords({
  leads,
  isSalesOnly,
  selfStaff,
  staffSelfProp
}) {
  const staffId = selfStaff?.id || staffSelfProp?.id;
  const liveLeads = useMemo(
    () => leads.filter((lead) => !isArchiveSource(lead.source)),
    [leads]
  );
  const effectiveLeads = useMemo(() => {
    if (!isSalesOnly) return liveLeads;
    return liveLeads.filter((lead) => lead.assignedSalesId === staffId || lead.assignedCsId === staffId);
  }, [isSalesOnly, liveLeads, staffId]);
  return { effectiveLeads };
}
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  setStaleDays,
  useLeadEffectiveRecords,
  useLeadFilteringData
});
