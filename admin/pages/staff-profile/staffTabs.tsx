import React from 'react';
import { BarChart3, Activity, CreditCard, Settings, Clock, LayoutDashboard, MessageSquare, ListChecks } from 'lucide-react';
import type { StaffProfileData } from './types';

export type StaffTab = 'overview' | 'reports' | 'messages' | 'tasks' | 'attendance' | 'activity' | 'bookings' | 'settings';

/** ?tab= decides which tab opens, so a link can point at one. Anything unrecognised falls back to the overview rather than a blank page. */
export const STAFF_TABS: StaffTab[] = ['overview', 'reports', 'messages', 'tasks', 'attendance', 'activity', 'bookings', 'settings'];

export type StaffTabEntry = { key: StaffTab; label: string; icon: React.ReactNode; badge?: number };

export function buildStaffTabs(profile: StaffProfileData | null): StaffTabEntry[] {
  return [
    { key: 'overview', label: 'نظرة عامة', icon: <LayoutDashboard size={15} /> },
    { key: 'reports', label: 'التقارير', icon: <BarChart3 size={15} /> },
    { key: 'messages', label: 'المراسلات', icon: <MessageSquare size={15} /> },
    // profile?.tasks, not profile.tasks: guarding only the outer object left the
    // whole page to crash on a payload that arrived without this one section —
    // the error boundary then replaced the profile with "حدث خطأ غير متوقع",
    // which tells the user nothing and hides the parts that did load.
    { key: 'tasks', label: 'المهام', icon: <ListChecks size={15} />, badge: profile?.tasks ? profile.tasks.todo + profile.tasks.inProgress : undefined },
    { key: 'attendance', label: 'الحضور والانصراف', icon: <Clock size={15} /> },
    { key: 'activity', label: 'سجل النشاط', icon: <Activity size={15} /> },
    { key: 'bookings', label: 'الحجوزات', icon: <CreditCard size={15} /> },
    { key: 'settings', label: 'الإعدادات', icon: <Settings size={15} /> },
  ];
}

/** The bar under the hero; it sticks while the page scrolls. */
export function StaffTabBar({ tabs, active, onChange }: { tabs: StaffTabEntry[]; active: StaffTab; onChange: (tab: StaffTab) => void }) {
  return (
    <div className="sticky top-0 z-20 border-b border-slate-200 bg-white/95 shadow-sm backdrop-blur px-4 md:px-8">
      <div className="mx-auto flex max-w-6xl min-w-0 gap-0 overflow-x-auto">
        {tabs.map(tab => (
          <button
            key={tab.key}
            onClick={() => onChange(tab.key)}
            className={`flex shrink-0 items-center gap-1.5 px-5 py-3.5 text-sm font-bold border-b-2 transition-colors whitespace-nowrap ${
              active === tab.key
                ? 'border-indigo-600 text-indigo-700'
                : 'border-transparent text-slate-500 hover:text-slate-800'
            }`}
          >
            {tab.icon}
            {tab.label}
            {tab.badge ? (
              <span className="rounded-full bg-indigo-100 px-1.5 text-[10px] font-black text-indigo-700">{tab.badge}</span>
            ) : null}
          </button>
        ))}
      </div>
    </div>
  );
}
