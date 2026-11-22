// Stands in for admin/context/siteDataSlices in a screen test (the values are on globalThis.__SITE_DATA__).
const data = () => globalThis.__SITE_DATA__ || {};
export const useStaticData = data;
export const useCrmData = data;
export const useFinanceData = data;
export const StaticDataContext = null;
export const CrmDataContext = null;
export const FinanceDataContext = null;
