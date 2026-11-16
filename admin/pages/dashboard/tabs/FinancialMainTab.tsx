import FinancialTab from './FinancialTab';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

/** «الحسابات»: the books (FinancialTab holds the screen; every figure and list in it is the server's — expenses a page at a time, instalments, payments, exports). */
export default function FinancialMainTab({ notify, branchFilter }: { notify: NotifyFn; branchFilter?: string }) {
  return <FinancialTab notify={notify} branchFilter={branchFilter} />;
}
