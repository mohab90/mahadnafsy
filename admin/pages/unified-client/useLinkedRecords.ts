import { useEffect, useState } from 'react';
import { mysqlAdmin } from '../../lib/mysqlapi';
import { fetchClientsByIds } from '../dashboard/useClientsByIds';
import { normalizeLeads } from '../../context/site-data-hooks/crmRows';
import { CRM_CHANGED_EVENT } from '../../lib/crmChanged';
import type { LeadItem, SubscriberItem } from '../../types';

/**
 * The client a lead became, and the lead a client came from, read from the server. The page looked for them in «the 500 newest» clients
 * and leads it downloaded on every open (18 Nov 2026), so anyone older had no link — and a payment on such a lead made a second client.
 */
export function useLinkedRecords(lead: LeadItem | undefined, subscriber: SubscriberItem | undefined): { linkedSub?: SubscriberItem; linkedLead?: LeadItem } {
  const [linkedSub, setLinkedSub] = useState<SubscriberItem | undefined>();
  const [linkedLead, setLinkedLead] = useState<LeadItem | undefined>();
  const [tick, setTick] = useState(0);
  const leadId = lead?.id || '';
  const sourceLeadId = subscriber?.leadId || '';

  useEffect(() => {
    const onChanged = () => setTick(t => t + 1);
    window.addEventListener(CRM_CHANGED_EVENT, onChanged);
    return () => window.removeEventListener(CRM_CHANGED_EVENT, onChanged);
  }, []);

  useEffect(() => {
    let alive = true;
    if (!leadId) { setLinkedSub(undefined); return undefined; }
    mysqlAdmin.adminGet<{ clients: Record<string, { id: string } | undefined> }>(`/admin/leads/clients?ids=${encodeURIComponent(leadId)}`)
      .then(async ({ clients }) => {
        const id = clients?.[leadId]?.id;
        const rows = id ? await fetchClientsByIds([id]) : [];
        if (alive) setLinkedSub(rows[0]);
      })
      .catch(() => { /* no link shown; the page works without it */ });
    return () => { alive = false; };
  }, [leadId, tick]);

  useEffect(() => {
    let alive = true;
    if (!sourceLeadId) { setLinkedLead(undefined); return undefined; }
    mysqlAdmin.listLeadsByIds([sourceLeadId])
      .then(rows => { if (alive) setLinkedLead(normalizeLeads(rows)[0]); })
      .catch(() => { /* the source is simply not shown */ });
    return () => { alive = false; };
  }, [sourceLeadId]);

  return { linkedSub, linkedLead };
}
