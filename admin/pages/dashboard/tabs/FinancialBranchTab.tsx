import React from 'react';
import { useAccess } from '../../../hooks/useAccess';
import FinancialTab from './FinancialTab';

const BranchBooksSummary = React.lazy(() => import('./financial/BranchBooksSummary'));

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/**
 * «حسابات الدقي» / «حسابات التجمع» (FinancialTab holds the screen; a branch's books hold no orders — the online ones are the main books').
 * The branch manager does not hold the accounts (22 Nov 2026): he opens his branch's two boxes and its month instead (BranchBooksSummary).
 */
export default function FinancialBranchTab({ notify, branchFilter }: { notify: NotifyFn; branchFilter?: string }) {
  const access = useAccess();
  if (!access.can('view_financial') && access.can('branch_books')) {
    return (
      <React.Suspense fallback={<div className="flex items-center justify-center py-16"><span className="h-6 w-6 animate-spin rounded-full border-2 border-emerald-500 border-t-transparent" /></div>}>
        <BranchBooksSummary notify={notify} />
      </React.Suspense>
    );
  }
  return <FinancialTab notify={notify} branchFilter={branchFilter} />;
}
