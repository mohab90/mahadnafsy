import { useCallback, useEffect, useMemo, useState } from 'react';
import { askRejectionReason } from '../../../../lib/rejectionReason';
import { arabicReason } from '../../../../lib/apiErrorText';
import { mysqlAdmin } from '../../../../lib/mysqlapi';
import type { PaymentProof } from '../../../../types';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;
type ProofFilter = 'PENDING' | 'APPROVED' | 'REJECTED' | 'ALL';

interface UsePaymentProofsReviewArgs {
  notify: NotifyFn;
  reloadSubscribers: () => Promise<void>;
  branchFilter?: string;
}

const PROOF_PAGE = 200;

export function usePaymentProofsReview({
  notify,
  reloadSubscribers,
  branchFilter,
}: UsePaymentProofsReviewArgs) {
  const [allProofs, setAllProofs] = useState<PaymentProof[] | null>(null);
  const [proofsLoading, setProofsLoading] = useState(false);
  const [proofFilter, setProofFilter] = useState<ProofFilter>('PENDING');
  const [reviewingProofId, setReviewingProofId] = useState<string | null>(null);
  const [proofsReviewerNote, setProofsReviewerNote] = useState('');
  const [proofsReviewLoading, setProofsReviewLoading] = useState(false);
  const [proofImages, setProofImages] = useState<Record<string, string>>({});

  // A page at a time, the open ones first (the server held the newest 500); the counts are the database's over every receipt.
  const [proofCounts, setProofCounts] = useState<Record<string, number>>({});
  const [moreProofs, setMoreProofs] = useState(false);
  const loadAllProofs = useCallback(async () => {
    setProofsLoading(true);
    try {
      const [rows, counts] = await Promise.all([
        mysqlAdmin.listPaymentProofs({ branch: branchFilter, limit: PROOF_PAGE }) as unknown as Promise<PaymentProof[]>,
        mysqlAdmin.countPaymentProofs(branchFilter),
      ]);
      setAllProofs(rows);
      setMoreProofs(rows.length === PROOF_PAGE);
      setProofCounts(counts.byStatus || {});
    } catch {
      notify('error', 'تعذر تحميل إيصالات الدفع من السيرفر.');
    } finally {
      setProofsLoading(false);
    }
  }, [branchFilter, notify]);

  useEffect(() => {
    loadAllProofs();
  }, [loadAllProofs]);
  const loadOlderProofs = useCallback(async () => {
    setProofsLoading(true);
    try {
      const rows = await mysqlAdmin.listPaymentProofs({ branch: branchFilter, limit: PROOF_PAGE, offset: allProofs?.length || 0 }) as unknown as PaymentProof[];
      setAllProofs(previous => [...(previous || []), ...rows]);
      setMoreProofs(rows.length === PROOF_PAGE);
    } catch {
      notify('error', 'تعذر تحميل إيصالات أقدم.');
    } finally {
      setProofsLoading(false);
    }
  }, [allProofs, branchFilter, notify]);

  const loadProofImg = (id: string) => {
    if (proofImages[id]) return;
    mysqlAdmin.getPaymentProofImage(id, branchFilter).then((result) => {
      const { image } = result;
      if (image) setProofImages((previous) => ({ ...previous, [id]: image }));
    }).catch(() => notify('error', 'تعذر تحميل صورة الإيصال.'));
  };

  const handleProofReview = async (proofId: string, action: 'approve' | 'reject') => {
    // A rejected receipt is explained: the note on the screen, else asked for here.
    let reviewerNote = proofsReviewerNote.trim();
    if (action === 'reject' && reviewerNote.length < 3) {
      const reason = await askRejectionReason('الإيصال');
      if (reason === null) return;
      reviewerNote = reason;
    }
    setProofsReviewLoading(true);
    try {
      const result = await mysqlAdmin.reviewPaymentProof(proofId, action, reviewerNote || undefined, branchFilter);
      if (action === 'approve' && !result.pendingSecondApproval) await reloadSubscribers();
      setAllProofs((previous) => previous ? previous.map((proof) => proof.id === proofId ? {
        ...proof,
        status: result.status as PaymentProof['status'],
        ...(result.pendingSecondApproval
          ? {
              first_review_note: proofsReviewerNote || null,
              first_reviewed_at: new Date().toISOString(),
            }
          : {
              reviewer_note: reviewerNote || null,
              reviewed_at: new Date().toISOString(),
            }),
      } : proof) : previous);
      setReviewingProofId(null);
      setProofsReviewerNote('');
      notify('success', result.pendingSecondApproval
        ? 'تم تسجيل الاعتماد الأول؛ العملية الحساسة تنتظر مراجعًا ثانيًا.'
        : action === 'approve' ? 'تم قبول الإيصال وإضافة الدفعة.' : 'تم رفض الإيصال وسبب الرفض وصل للموظف المسئول.');
    } catch (error) {
      notify('error', arabicReason(error, 'حدث خطأ أثناء مراجعة الإيصال.'));
    } finally {
      setProofsReviewLoading(false);
    }
  };

  const pendingProofsCount = useMemo(
    () => Number(proofCounts.PENDING) || 0,
    [proofCounts],
  );

  return {
    allProofs,
    proofCounts,
    moreProofs,
    loadOlderProofs,
    proofsLoading,
    proofFilter,
    setProofFilter,
    reviewingProofId,
    setReviewingProofId,
    proofsReviewerNote,
    setProofsReviewerNote,
    proofsReviewLoading,
    proofImages,
    loadAllProofs,
    loadProofImg,
    handleProofReview,
    pendingProofsCount,
  };
}
