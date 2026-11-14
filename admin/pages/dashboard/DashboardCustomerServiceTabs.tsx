import React, { Suspense } from 'react';

import {
  ContactsTab,
  JoinUsAdminTab,
} from './lazyTabs';
import FinancialRefundsPanel from './tabs/financial/FinancialRefundsPanel';
import type { TabKey } from './navigation';
import { TabErrorBoundary } from '../../../shared/ui/TabErrorBoundary';
import type { Bundle, Course, SubscriberItem } from '../../types';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

type Props = {
  activeTab: TabKey;
  courses: Course[];
  bundles: Bundle[];
  updateSubscriber: (subscriber: SubscriberItem) => void;
  notify: NotifyFn;
  refundActionSaving: string | null;
  setRefundActionSaving: React.Dispatch<React.SetStateAction<string | null>>;
};

const spinner = (color: string) => (
  <div className="flex items-center justify-center p-16">
    <span className={`w-6 h-6 border-2 ${color} border-t-transparent rounded-full animate-spin`} />
  </div>
);

export function DashboardCustomerServiceTabs({
  activeTab,
  notify,
}: Props) {
  // Who may open the tab is decided before this renders (the tab's permissions in dashboardShared.tsx, the same the list route asks); every one of them gets the panel.
  if (activeTab === 'refund_requests') {
    return (
      <FinancialRefundsPanel
        notify={(message, tone) => notify(tone === 'error' ? 'error' : 'success', message)}
      />
    );
  }

  if (activeTab === 'contacts') {
    return (
      <Suspense fallback={spinner('border-primary-500')}>
        <TabErrorBoundary>
          <ContactsTab />
        </TabErrorBoundary>
      </Suspense>
    );
  }

  if (activeTab === 'join_us') {
    return (
      <Suspense fallback={spinner('border-indigo-500')}>
        <TabErrorBoundary>
          <JoinUsAdminTab group="staff" />
        </TabErrorBoundary>
      </Suspense>
    );
  }

  return null;
}
