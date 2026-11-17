import React, { useState, useEffect, useCallback } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { Save, RotateCcw, Loader2 } from 'lucide-react';
import {
  COLOR,
  SECTIONS,
  type ExchangeRates,
  type Financial,
  type General,
  type ListItem,
  type SectionKey,
} from './systemSettingsSchema';
import { CountriesSection, CurrenciesSection, ListSection } from './systemSettingsListSections';
import { FinancialSection, GeneralSection } from './systemSettingsCoreSections';
import SaasSetupWizard from './SaasSetupWizard';
import { SAAS_UI } from '../../../lib/productMode';
import { GrowthOpsSection } from './GrowthOpsSection';
import { MeetingIntegrationSection } from './MeetingIntegrationSection';
import { DriveSettingsSection } from './DriveSettingsSection';
import ActiveSessionsSection from './ActiveSessionsSection';
import { useSystemSettings } from './system-settings/useSystemSettings';
import SystemSettingsSidebar from './system-settings/SystemSettingsSidebar';
import ExchangeRatesSection from './system-settings/ExchangeRatesSection';
import Security2FASection from './system-settings/Security2FASection';
import BackupSection from './system-settings/BackupSection';
import TenantDomainSection from './system-settings/TenantDomainSection';
import CustomerPaymentChannels from './system-settings/CustomerPaymentChannels';
import type { NotifyFn } from './system-settings/systemSettingsApi';

interface Props { notify: NotifyFn; }

/** The sections that carry their own screen and their own buttons: no list, no «إعادة» / «حفظ» here. */
const SELF_CONTAINED: SectionKey[] = ['security', 'backups', 'growth', 'meetings', 'drive'];
const OWN_BODY: string[] = ['general', 'financial', 'exchange_rates', 'currencies', 'countries', 'security', 'growth', 'meetings', 'drive', 'backups'];

// ─── Main Component ───────────────────────────────────────────────────────
const SystemSettingsTab: React.FC<Props> = ({ notify }) => {
  // The section comes from the URL, so every one of them can be linked to.
  const navigate = useNavigate();
  const { param } = useParams<{ param?: string }>();
  const sectionFromUrl = SECTIONS.some(s => s.key === param) ? (param as SectionKey) : 'general';
  const [active, setActive] = useState<SectionKey>(sectionFromUrl);

  // Following a link, or the back button, changes the URL; the screen follows.
  useEffect(() => { setActive(sectionFromUrl); }, [sectionFromUrl]);

  const openSection = useCallback((key: SectionKey) => {
    setActive(key);
    navigate(`/dashboard/system_settings/${key}`);
  }, [navigate]);

  const { data, dirty, saving, globalLoading, gateway, changeGateway, save, reset, mutate, mutateField } = useSystemSettings(notify);

  const activeSec = SECTIONS.find(s => s.key === active)!;
  const c = COLOR[activeSec.color];

  if (globalLoading) return (
    <div className="flex items-center justify-center h-64">
      <Loader2 className="animate-spin text-indigo-500 ml-3" size={28}/>
      <span className="text-gray-500 text-sm">جاري تحميل الإعدادات...</span>
    </div>
  );

  return (
    <div className="flex flex-col gap-4 md:flex-row" dir="rtl">
      <SystemSettingsSidebar active={active} dirty={dirty} onOpen={openSection} />

      {/* Main content */}
      <main className="flex-1 min-w-0">
        {SAAS_UI && <SaasSetupWizard data={data} setActive={setActive} />}

        {/* Section header */}
        <div className={`${c.bg} border ${c.border} rounded-2xl p-4 mb-4 flex items-center justify-between`}>
          <div className="flex items-center gap-3">
            <div className={`w-9 h-9 rounded-xl ${c.bg} border ${c.border} flex items-center justify-center`}>
              <activeSec.icon size={18} className={c.text}/>
            </div>
            <div>
              <h3 className={`font-bold text-base ${c.text}`}>{activeSec.label}</h3>
              {activeSec.source === 'content' && (
                <p className="text-xs text-blue-500">⚡ يحفظ مباشرة ويؤثر على كل أجزاء النظام</p>
              )}
              {dirty.has(active) && <p className="text-xs text-amber-600">⚠ يوجد تغييرات غير محفوظة</p>}
            </div>
          </div>
          <div className="flex items-center gap-2">
            {!SELF_CONTAINED.includes(active) && (<>
            <button onClick={() => reset(active)}
              className="flex items-center gap-1 px-3 py-1.5 text-xs border border-gray-200 rounded-lg text-gray-500 hover:bg-gray-50 transition">
              <RotateCcw size={12}/> إعادة
            </button>
            <button onClick={() => save(active)} disabled={!dirty.has(active) || saving.has(active)}
              className={`flex items-center gap-1 px-4 py-1.5 text-xs font-bold rounded-lg transition ${
                dirty.has(active) && !saving.has(active)
                  ? 'bg-emerald-500 hover:bg-emerald-600 text-white'
                  : 'bg-gray-100 text-gray-400 cursor-not-allowed'
              }`}>
              {saving.has(active) ? <Loader2 size={12} className="animate-spin"/> : <Save size={12}/>}
              حفظ
            </button>
            </>)}
          </div>
        </div>

        {/* Body */}
        {active === 'general'            && <>
          <GeneralSection data={data.general as General} mutateField={(f,v) => mutateField('general', f, v)}/>
          {SAAS_UI && <TenantDomainSection notify={notify} />}
        </>}
        {active === 'financial'          && <FinancialSection   data={data.financial as Financial}       mutateField={(f,v) => mutateField('financial', f, v)}/>}
        {active === 'exchange_rates'     && <ExchangeRatesSection data={data.exchange_rates as ExchangeRates} mutateField={(f,v) => mutateField('exchange_rates', f, v)}/>}
        {active === 'currencies'         && <CurrenciesSection   data={data.currencies as ListItem[]}    mutate={v => mutate('currencies', v)} c={c}/>}
        {active === 'countries'          && <CountriesSection    data={data.countries as ListItem[]}     mutate={v => mutate('countries', v)} c={c}/>}
        {active === 'security'           && <Security2FASection />}
        {active === 'security'           && <ActiveSessionsSection notify={notify} />}
        {active === 'growth'             && <GrowthOpsSection    notify={notify} />}
        {active === 'meetings'           && <MeetingIntegrationSection notify={notify} />}
        {active === 'drive'              && <DriveSettingsSection />}
        {active === 'backups'            && <BackupSection       notify={notify} />}
        {!OWN_BODY.includes(active) && (
          <>
            <ListSection data={data[active] as ListItem[]} mutate={v => mutate(active, v)} c={c} sectionKey={active}/>
            {active === 'payment_methods' && <CustomerPaymentChannels gateway={gateway} onChange={changeGateway} />}
          </>
        )}
      </main>
    </div>
  );
};

export default SystemSettingsTab;
