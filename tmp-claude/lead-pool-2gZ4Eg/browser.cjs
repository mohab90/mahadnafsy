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

// ../../../../tmp-claude/lead-pool-2gZ4Eg/entry.ts
var entry_exports = {};
__export(entry_exports, {
  ARCHIVE_SOURCE_PREFIXES: () => ARCHIVE_SOURCE_PREFIXES,
  POOL_REASON_LABELS: () => POOL_REASON_LABELS,
  TERMINAL_LEAD_STATUSES: () => TERMINAL_LEAD_STATUSES,
  isArchiveSource: () => isArchiveSource,
  isDawliNewLead: () => isDawliNewLead,
  isInternationalLead: () => isInternationalLead,
  isLocalNewLead: () => isLocalNewLead,
  isUndistributedLead: () => isUndistributedLead,
  poolBreakdownOf: () => poolBreakdownOf,
  poolReasonOf: () => poolReasonOf
});
module.exports = __toCommonJS(entry_exports);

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
var CONVERTED_LEAD_STATUSES = /* @__PURE__ */ new Set(["converted", "won"]);

// ../admin/pages/dashboard/tabs/leads/leadSourceGroups.ts
var ARCHIVE_SOURCE_PREFIXES = ["\u0645\u062D\u0644\u064A \u0642\u062F\u064A\u0645", "\u062F\u0648\u0644\u064A \u0642\u062F\u064A\u0645", "\u0627\u0633\u062A\u064A\u0631\u0627\u062F"];
var isArchiveSource = (source) => {
  const value = String(source || "").trim();
  return ARCHIVE_SOURCE_PREFIXES.some((prefix) => value.startsWith(prefix));
};
var INTERNATIONAL_BRANCHES = ["ONLINE_ABROAD", "ONLINE_SAUDI"];
var isInternationalLead = (lead) => {
  const branch = String(lead.branch || "").trim().toUpperCase().replace(/[\s-]+/g, "_");
  if (INTERNATIONAL_BRANCHES.includes(branch)) return true;
  return String(lead.source || "").trim().startsWith("\u062F\u0648\u0644\u064A");
};
var poolReasonOf = (lead) => {
  const status = String(lead.status || "").trim().toLowerCase();
  if (CONVERTED_LEAD_STATUSES.has(status)) return null;
  if (lead.hidden) return String(lead.phone || "").trim() || String(lead.email || "").trim() ? "hidden" : null;
  if (isArchiveSource(lead.source)) return null;
  if (status === "archived") return "archived";
  if (lead.assignedSalesId || lead.assignedCsId) return null;
  return TERMINAL_LEAD_STATUSES.has(status) ? "closed" : "waiting";
};
var POOL_REASON_LABELS = {
  waiting: "\u0645\u0633\u062A\u0646\u064A \u062A\u0648\u0632\u064A\u0639",
  closed: "\u0645\u0642\u0641\u0648\u0644 \u0645\u0646 \u063A\u064A\u0631 \u0645\u0646\u062F\u0648\u0628",
  archived: "\u0645\u0624\u0631\u0634\u0641",
  hidden: "\u0645\u062E\u0641\u064A"
};
var isUndistributedLead = (lead) => poolReasonOf(lead) === "waiting";
var isLocalNewLead = (lead) => poolReasonOf(lead) !== null && !isInternationalLead(lead);
var isDawliNewLead = (lead) => poolReasonOf(lead) !== null && isInternationalLead(lead);
var poolBreakdownOf = (leads) => {
  const counts = { waiting: 0, closed: 0, archived: 0, hidden: 0 };
  for (const lead of leads) {
    const reason = poolReasonOf(lead);
    if (reason) counts[reason]++;
  }
  return counts;
};
// Annotate the CommonJS export names for ESM import in node:
0 && (module.exports = {
  ARCHIVE_SOURCE_PREFIXES,
  POOL_REASON_LABELS,
  TERMINAL_LEAD_STATUSES,
  isArchiveSource,
  isDawliNewLead,
  isInternationalLead,
  isLocalNewLead,
  isUndistributedLead,
  poolBreakdownOf,
  poolReasonOf
});
