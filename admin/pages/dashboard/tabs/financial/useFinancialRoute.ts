import { useCallback, useEffect, useRef, useState, type SetStateAction } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { FINANCIAL_SCREENS } from './FinancialSubTabs';
import { BRANCH_SUB_TABS, type FinancialSubTab } from './financialTabUtils';
import { useAggregateFinance } from '../../../../hooks/useAggregateFinance';

/**
 * Which screen of the books is open. A branch's books open on its boxes; the main books on the cockpit — unless the address names a screen:
 * /dashboard/financial/<screen>. The screen is in the URL so a refresh, the back button and a shared link land on it.
 * An account that sees only its own clients' money (the collection desk) has no books to read: the cockpit, the boxes, the P&L and the receipt gaps answer 403 for it.
 */
export function useFinancialRoute(branchFilter?: string) {
  const aggregate = useAggregateFinance();
  const navigate = useNavigate();
  const { tab: routeTab, param: routeScreen } = useParams<{ tab?: string; param?: string }>();
  // A box opened from «الخزائن» travels in the address (?method=&from=&to=): every step through the panel rebuilds the screen (App.tsx keys its error boundary on the path), so state set here would be gone before the register drew.
  const [registerQuery, setRegisterQuery] = useSearchParams();
  const orderMethodFilter = registerQuery.get('method') || '';
  const registerRange = { from: registerQuery.get('from') || undefined, to: registerQuery.get('to') || undefined };
  const screenAllowed = useCallback((screen?: string): screen is FinancialSubTab =>
    !!screen && (FINANCIAL_SCREENS as string[]).includes(screen) && (!branchFilter || BRANCH_SUB_TABS.includes(screen as FinancialSubTab))
      && (aggregate || (screen !== 'cockpit' && screen !== 'boxes')), [branchFilter, aggregate]);
  const defaultScreen: FinancialSubTab = !aggregate ? 'overview' : branchFilter ? 'boxes' : 'cockpit';
  const [financialSubTab, setFinancialSubTabState] = useState<FinancialSubTab>(() => (screenAllowed(routeScreen) ? routeScreen : defaultScreen));
  useEffect(() => {
    setFinancialSubTabState(screenAllowed(routeScreen) ? routeScreen : defaultScreen);
  }, [routeScreen, screenAllowed, defaultScreen]);
  const subTabRef = useRef(financialSubTab);
  subTabRef.current = financialSubTab;
  const setFinancialSubTab = useCallback((next: SetStateAction<FinancialSubTab>) => {
    const value = typeof next === 'function' ? next(subTabRef.current) : next;
    if (value === subTabRef.current) return;
    setFinancialSubTabState(value);
    if (routeTab) navigate(`/dashboard/${routeTab}/${value}`);
  }, [navigate, routeTab]);
  /** «إضافة مصروف» from another screen: move to «المصروفات» with the request in the address (the move rebuilds the screen). */
  const moveToExpensesToAdd = () => {
    if (routeTab && subTabRef.current !== 'expenses') { setFinancialSubTabState('expenses'); navigate(`/dashboard/${routeTab}/expenses?add=expense`); }
  };

  return { aggregate, navigate, routeTab, registerQuery, setRegisterQuery, orderMethodFilter, registerRange, financialSubTab, setFinancialSubTab, moveToExpensesToAdd };
}
