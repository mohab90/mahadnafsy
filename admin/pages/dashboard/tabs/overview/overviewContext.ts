import type { ConsultationItem, Course, LeadItem, StaffMember, SubscriberItem } from '../../../../types';
import type { TabKey } from '../../navigation';
import type { useStaffOverview } from '../../useStaffOverview';
import type { ModalRow } from './overviewFigures';

type OnlineUser = { uid: string; email?: string; displayName?: string; lastActiveAt: string };

/** What the role overviews take from the overview screen. */
export interface OverviewContext {
  currentStaff: StaffMember | null;
  staffOverview: ReturnType<typeof useStaffOverview>;
  collectionMonthlyTarget: number;
  setCollectionMonthlyTarget: (value: number) => void;
  targetPeriod: string;
  isAdmin: boolean;
  isOnlineManager: boolean;
  subscribers: SubscriberItem[];
  staffMembers: StaffMember[];
  onlineTeamMembers: StaffMember[];
  onlineUsers: OnlineUser[];
  courses: Course[];
  leads: LeadItem[];
  consultations: ConsultationItem[];
  notify: (type: 'success' | 'error' | 'info', text: string) => void;
  setActiveTab: (tab: TabKey) => void;
  navigate: (path: string) => void;
  setKpiModal: (m: { title: string; rows: { label: string; sub?: string }[] } | null) => void;
  openFetched: (title: string, load: () => Promise<ModalRow[]>) => void;
}
