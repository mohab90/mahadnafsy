// Stands in for admin/context/SiteDataContext in a screen test: the test puts the values the screen reads on globalThis.__SITE_DATA__.
export const useSiteData = () => globalThis.__SITE_DATA__ || {};
export const useEnsureLectures = () => undefined;
export const useEnsureSiteLists = () => undefined;
export const SiteDataProvider = ({ children }) => children;
