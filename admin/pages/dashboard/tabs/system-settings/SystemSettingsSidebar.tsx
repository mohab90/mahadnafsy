import React from 'react';
import { Link } from 'react-router-dom';
import { Settings } from 'lucide-react';
import { COLOR, SECTIONS, SECTION_GROUPS, type SectionKey } from '../systemSettingsSchema';

/** The section list — a scrolling strip on a phone, grouped headings beside the page on a wide screen. A dot marks a section with unsaved changes. */
const SystemSettingsSidebar: React.FC<{ active: SectionKey; dirty: Set<SectionKey>; onOpen: (key: SectionKey) => void }> = ({ active, dirty, onOpen }) => (
  <aside className="md:w-56 md:flex-shrink-0">
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden md:sticky md:top-4">
      <div className="px-4 py-3 bg-gradient-to-l from-indigo-600 to-violet-600 text-white flex items-center justify-between gap-2">
        <h2 className="font-bold text-sm flex items-center gap-2"><Settings size={14}/> إعدادات الإدارة</h2>
        <Link to="/dashboard/settings_hub" className="text-[11px] font-bold text-indigo-100 hover:text-white">كل الإعدادات ←</Link>
      </div>
      <nav className="p-2 flex gap-1 overflow-x-auto md:block md:space-y-0.5 md:overflow-visible">
        {SECTION_GROUPS.map(group => (
          <div key={group.title} className="flex gap-1 md:block md:space-y-0.5 md:pb-1.5">
            <p className="hidden md:block px-3 pt-2 pb-0.5 text-[10px] font-extrabold uppercase tracking-wide text-gray-400">{group.title}</p>
            {SECTIONS.filter(sec => (group.keys as string[]).includes(sec.key)).map(sec => {
              const Icon = sec.icon;
              const isActive = active === sec.key;
              const isDirty = dirty.has(sec.key as SectionKey);
              return (
                <button key={sec.key} onClick={() => onOpen(sec.key as SectionKey)}
                  className={`whitespace-nowrap md:w-full text-right px-3 py-2 rounded-xl text-xs font-medium flex items-center gap-2 transition-all ${
                    isActive ? `${COLOR[sec.color].bg} ${COLOR[sec.color].text} font-bold` : 'text-gray-600 hover:bg-gray-50'
                  }`}>
                  <Icon size={13} className="flex-shrink-0"/>
                  <span className="flex-1 truncate">{sec.label}</span>
                  {isDirty && <span className="w-1.5 h-1.5 rounded-full bg-amber-400 flex-shrink-0"/>}
                  {sec.source === 'content' && !isActive && <span className="text-[9px] text-blue-400 font-normal hidden sm:block">مباشر</span>}
                </button>
              );
            })}
          </div>
        ))}
      </nav>
    </div>
  </aside>
);

export default SystemSettingsSidebar;
