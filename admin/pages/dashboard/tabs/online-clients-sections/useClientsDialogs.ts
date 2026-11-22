import { useState } from 'react';
import type { SubscriberItem } from '../../../../types';

type BulkAction = null | 'pause' | 'finish' | 'delete' | 'assign';

/** Which of the screen's dialogs and menus is open: the settings menu, the staff-built tabs, the collection settings, the import, the installments of a client, the housing of one. */
export function useClientsDialogs() {
  const [daqqiSettingsOpen, setDaqqiSettingsOpen] = useState(false);
  // The distribution of clients between the customer-service team (ViewTabsBar) is running.
  const [subCsDistributing, setSubCsDistributing] = useState(false);
  // The staff-built tabs dialog, opened from this screen's own settings menu.
  const [showSectionTabs, setShowSectionTabs] = useState(false);
  const [collectionSettingsOpen, setCollectionSettingsOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  // "تفاصيل" popup for online_clients table
  const [installmentsRow, setInstallmentsRow] = useState<SubscriberItem | null>(null);
  const [housingRow, setHousingRow] = useState<SubscriberItem | null>(null);
  const [housingRoundId, setHousingRoundId] = useState('');
  return {
    daqqiSettingsOpen, setDaqqiSettingsOpen, subCsDistributing, setSubCsDistributing, showSectionTabs, setShowSectionTabs, collectionSettingsOpen, setCollectionSettingsOpen, importOpen, setImportOpen,
    installmentsRow, setInstallmentsRow, housingRow, housingRoundId, setHousingRoundId,
    openHousing: (row: SubscriberItem) => { setHousingRow(row); setHousingRoundId(''); },
    closeHousing: () => setHousingRow(null),
  };
}

/** The rows ticked in the table, and the bulk action waiting for its confirmation (and the person it assigns to). */
export function useBulkSelection() {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirm, setConfirm] = useState<BulkAction>(null);
  const [assignTo, setAssignTo] = useState('');
  return { selected, setSelected, confirm, setConfirm, assignTo, setAssignTo };
}
