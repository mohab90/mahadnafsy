import { useState } from 'react';
import type { ChangeEvent } from 'react';
import { compressImage } from '../../../shared/imageCompress';
import { mysqlClient } from '../../lib/mysqlapi';
import type { PaymentProof } from '../../types';

/** The «ارفع إثبات الدفع» form of حسابي › المدفوعات: its fields, the list of what was sent, the upload. */
export function useStudentPaymentProof() {
  const [showProofForm, setShowProofForm] = useState(false);
  const [proofAmount, setProofAmount] = useState('');
  const [proofCurrency, setProofCurrency] = useState<'EGP' | 'SAR' | 'USD'>('EGP');
  // Which channels exist is the admin's setting, read by the tab that renders
  // the picker; this only carries the customer's pick. It was a fixed union
  // that had to be kept in step with a second hardcoded list on /checkout, and
  // was not.
  const [proofMethod, setProofMethod] = useState('');
  const [proofCourseId, setProofCourseId] = useState('');
  const [proofNote, setProofNote] = useState('');
  const [proofImage, setProofImage] = useState<string | null>(null);
  const [proofImageName, setProofImageName] = useState('');
  const [proofSubmitting, setProofSubmitting] = useState(false);
  const [proofSuccess, setProofSuccess] = useState(false);
  const [proofError, setProofError] = useState('');
  const [myProofs, setMyProofs] = useState<PaymentProof[]>([]);
  const [proofsLoaded, setProofsLoaded] = useState(false);

  const loadMyProofs = () => {
    mysqlClient.getMyPaymentProofs().then(rows => {
      setMyProofs(rows as unknown as PaymentProof[]);
      setProofsLoaded(true);
    }).catch(() => setProofsLoaded(true));
  };

  const handleProofImageChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setProofImageName(file.name);
    try { setProofImage(await compressImage(file, 'receipt')); setProofError(''); }
    catch { setProofError('تعذّر قراءة الصورة — جرّب صورة تانية'); }
  };

  const handleSubmitProof = async () => {
    if (!proofAmount || parseFloat(proofAmount) <= 0) { setProofError('أدخل المبلغ المدفوع'); return; }
    setProofSubmitting(true);
    setProofError('');
    try {
      const orders = await mysqlClient.getMyOrders();
      const pendingOrder = orders.find(order =>
        ['PENDING', 'PAYMENT_PENDING', 'AWAITING_PAYMENT'].includes(String(order.status).toUpperCase()) &&
        (!proofCourseId || String(order.item_id) === String(proofCourseId)) &&
        Number(order.amount) === Number(proofAmount) &&
        String(order.currency).toUpperCase() === proofCurrency
      );
      if (!pendingOrder) throw new Error('لا يوجد طلب معلّق مطابق. ابدأ الطلب من صفحة الكورس أولاً.');
      const intent = await mysqlClient.createPaymentIntent({
        order_id: pendingOrder.id,
        provider: 'manual',
        idempotency_key: `dashboard:${pendingOrder.id}`,
      });
      await mysqlClient.submitPaymentProof({
        order_id: pendingOrder.id,
        payment_intent_id: intent.id,
        payment_method: proofMethod,
        proof_image: proofImage,
        note: proofNote || undefined,
      });
      setProofSuccess(true);
      setShowProofForm(false);
      setProofAmount(''); setProofNote(''); setProofImage(null); setProofImageName(''); setProofCourseId('');
      loadMyProofs();
      setTimeout(() => setProofSuccess(false), 5000);
    } catch (err: unknown) {
      setProofError(err instanceof Error ? err.message : 'حدث خطأ، حاول مرة أخرى');
    } finally { setProofSubmitting(false); }
  };
  return {
    showProofForm, setShowProofForm, proofAmount, setProofAmount, proofCurrency, setProofCurrency, proofMethod, setProofMethod, proofCourseId, setProofCourseId,
    proofNote, setProofNote, proofImage, setProofImage, proofImageName, setProofImageName, proofSubmitting, proofSuccess, proofError, setProofError, myProofs, proofsLoaded,
    loadMyProofs, handleProofImageChange, handleSubmitProof,
  };
}
