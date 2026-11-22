// Deleting a course or a track that has certificates asks what they do (owner, 22 Nov 2026):
//   keep the same name — they keep showing the deleted item's title,
//   move to an existing course or track the admin picks.
// A course or track with none is deleted at once, as before. The server refuses a delete that has certificates and no choice (api/lib/catalogItemDelete.js).

import { useState } from 'react';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { Bundle, Course } from '../../../../types';
import type { CertificateChoice } from '../../../../context/site-data-hooks/useCatalogState';
import CertificateChoiceDialog from './CertificateChoiceDialog';

type Kind = 'course' | 'bundle';
type Pending = { kind: Kind; id: string; title: string; issued: number; requested: number };

interface Params {
  courses: Course[];
  bundles: Bundle[];
  deleteCourse: (id: string, choice?: CertificateChoice) => Promise<boolean>;
  deleteBundle: (id: string, choice?: CertificateChoice) => Promise<boolean>;
  notify: (type: 'success' | 'error' | 'info', text: string) => void;
}

const label = (kind: Kind) => (kind === 'course' ? 'الكورس' : 'المسار');

/** `ask` starts a delete; `dialog` is drawn once beside the list. */
export function useDeleteWithCertificates({ courses, bundles, deleteCourse, deleteBundle, notify }: Params) {
  const [pending, setPending] = useState<Pending | null>(null);
  const [busy, setBusy] = useState(false);

  const run = async (kind: Kind, id: string, choice?: CertificateChoice) => {
    const ok = await (kind === 'course' ? deleteCourse(id, choice) : deleteBundle(id, choice));
    notify(ok ? 'success' : 'error', ok ? `تم حذف ${label(kind)}.` : `تعذر حذف ${label(kind)}.`);
    return ok;
  };

  /** Asks the server what hangs on the item; with nothing on it, deletes at once. */
  const ask = async (kind: Kind, id: string, title: string) => {
    try {
      const impact = await mysqlAdmin.certificateImpact(kind, id);
      if (!impact.total) return run(kind, id);
      setPending({ kind, id, title, issued: impact.issued, requested: impact.requested });
      return false;
    } catch (error) {
      notify('error', error instanceof Error && error.message ? error.message : `تعذر حذف ${label(kind)}.`);
      return false;
    }
  };

  const confirm = async (choice: CertificateChoice) => {
    if (!pending) return;
    setBusy(true);
    const ok = await run(pending.kind, pending.id, choice);
    setBusy(false);
    if (ok) setPending(null);
  };

  const dialog = pending ? (
    <CertificateChoiceDialog
      kindLabel={label(pending.kind)} title={pending.title} issued={pending.issued} requested={pending.requested} busy={busy}
      // Where the certificates can move to: every other course and track.
      targets={[
        ...courses.filter(row => row.id !== pending.id).map(row => ({ id: row.id, title: row.title, kind: 'كورس' })),
        ...bundles.filter(row => row.id !== pending.id).map(row => ({ id: row.id, title: row.title, kind: 'مسار' })),
      ]}
      onConfirm={confirm} onCancel={() => setPending(null)} />
  ) : null;

  return { ask, dialog };
}
