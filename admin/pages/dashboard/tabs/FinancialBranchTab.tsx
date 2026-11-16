import FinancialTab from './FinancialTab';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/** «حسابات الدقي» / «حسابات التجمع» (FinancialTab holds the screen; a branch's books hold no orders — the online ones are the main books'). */
export default function FinancialBranchTab({ notify, branchFilter }: { notify: NotifyFn; branchFilter?: string }) {
  return <FinancialTab notify={notify} branchFilter={branchFilter} />;
}
