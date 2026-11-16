import { useState } from 'react';
import type { OrderItem } from '../../../types';
import type { IncomingTransfer } from '../tabs/orders/IncomingTransfers';
import { useRememberedState } from '../../../lib/rememberedState';

/**
 * Orders/finance tab state: the order-list search/status/type/method/staff/
 * date filters, the review-queue sub-tabs (admin + online-manager variants),
 * and the transfer-linking modals
 * (add transfer, link transfer-to-order, link order-to-transfer); the add
 * form keeps its own draft (tabs/orders/IncomingTransfers.tsx). Lifted out of the Dashboard god-hub — pure UI
 * state (no effects) — returns identical names so the component body is
 * unchanged apart from the single destructure that replaces these 14
 * useState lines.
 */
export function useOrdersFinanceState() {
  const [orderSearch, setOrderSearch] = useRememberedState('orders.search', '');
  const [orderStatusFilter, setOrderStatusFilter] = useRememberedState<'all' | 'paid' | 'failed' | 'refunded'>('orders.status', 'all');
  const [orderTypeFilter, setOrderTypeFilter] = useRememberedState<'all' | 'course' | 'bundle' | 'consultation'>('orders.type', 'all');
  const [orderMethodFilter, setOrderMethodFilter] = useRememberedState<string>('orders.method', 'all');
  const [orderDateFrom, setOrderDateFrom] = useRememberedState('orders.from', '');
  const [orderDateTo, setOrderDateTo] = useRememberedState('orders.to', '');
  const [orderReviewTab, setOrderReviewTab] = useRememberedState<'review' | 'accepted' | 'failed' | 'transfers'>('orders.tab', 'review');
  const [orderStaffFilter, setOrderStaffFilter] = useRememberedState<string>('orders.staff', 'all');
  const [omOrdReviewTab, setOmOrdReviewTab] = useState<'review' | 'accepted' | 'failed'>('review');
  // -- Add Transfer Modal --
  const [showAddTransfer, setShowAddTransfer] = useState(false);
  // -- Link Transfer -> Pending Order modal --
  const [linkTransferModal, setLinkTransferModal] = useState<{ row: IncomingTransfer } | null>(null);
  // -- Link Pending Order -> Transfer modal --
  const [linkOrderModal, setLinkOrderModal] = useState<{ row: OrderItem } | null>(null);

  return {
    orderSearch, setOrderSearch,
    orderStatusFilter, setOrderStatusFilter,
    orderTypeFilter, setOrderTypeFilter,
    orderMethodFilter, setOrderMethodFilter,
    orderDateFrom, setOrderDateFrom,
    orderDateTo, setOrderDateTo,
    orderReviewTab, setOrderReviewTab,
    orderStaffFilter, setOrderStaffFilter,
    omOrdReviewTab, setOmOrdReviewTab,
    showAddTransfer, setShowAddTransfer,
    linkTransferModal, setLinkTransferModal,
    linkOrderModal, setLinkOrderModal,
  };
}
