import { useEffect, useState } from 'react';
import { useLocation } from 'react-router-dom';

export type UnifiedClientTab =
  | 'overview'
  | 'communications'
  | 'payments'
  | 'courses'
  | 'certificates'
  | 'loyalty'
  | 'installments'
  | 'consultations'
  | 'daqqi'
  | 'edit';

export function useUnifiedClientActiveTab() {
  const location = useLocation();
  const [activeTab, setActiveTab] = useState<UnifiedClientTab>(() => {
    // `?tab=edit` is the same ask from a screen without the router's state (lib/openClientFile.ts).
    const openTab = (location.state as { openTab?: string } | null)?.openTab || new URLSearchParams(location.search).get('tab');
    return (openTab as UnifiedClientTab) || 'overview';
  });

  useEffect(() => {
    const openTab = (location.state as { openTab?: string } | null)?.openTab;
    if (!openTab) return;

    const timer = window.setTimeout(() => {
      document.getElementById(`section-${openTab}`)?.scrollIntoView({ behavior: 'smooth' });
    }, 500);

    return () => window.clearTimeout(timer);
  }, [location.state]);

  return { activeTab, setActiveTab };
}
