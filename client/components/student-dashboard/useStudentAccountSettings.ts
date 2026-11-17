import { useEffect, useState } from 'react';
import { mysqlAuth } from '../../lib/mysqlapi';

/** حسابي › الإعدادات: the display name, the English name for the certificate, the password. */
export function useStudentAccountSettings({ authUser, subscribers, findMine, refreshMySubscriber }: {
  authUser: { displayName?: string | null } | null | undefined;
  subscribers: unknown[];
  findMine: () => { nameEn?: string } | undefined;
  refreshMySubscriber: () => Promise<unknown> | void;
}) {
  const [editingName, setEditingName] = useState(false);
  const [newName, setNewName] = useState('');
  const [nameSaving, setNameSaving] = useState(false);
  const [nameMsg, setNameMsg] = useState('');

  /* English name for certificate */
  const [newNameEn, setNewNameEn] = useState('');
  const [nameEnMsg, setNameEnMsg] = useState('');

  /* password change */
  const [pwCurrent, setPwCurrent] = useState('');
  const [pwNew, setPwNew] = useState('');
  const [pwConfirm, setPwConfirm] = useState('');
  const [pwSaving, setPwSaving] = useState(false);
  const [pwMsg, setPwMsg] = useState('');
  const [showPw, setShowPw] = useState(false);

  useEffect(() => {
    if (authUser) {
      setNewName(authUser.displayName || '');
    }
  }, [authUser]);

  // Keep nameEn in sync when subscriber loads
  useEffect(() => {
    const sub = findMine();
    if (sub?.nameEn) setNewNameEn(sub.nameEn);
  // Deliberately keyed on subscribers alone: this seeds the English-name field
  // when the subscriber record arrives. authUser is only read to find the row,
  // and re-running on every token refresh would overwrite what the user has
  // typed into that field.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [subscribers]);

  const handleSaveName = async () => {
    if (!newName.trim()) return;
    setNameSaving(true);
    try {
      await mysqlAuth.updateProfile(newName.trim());
      setNameMsg('تم تحديث الاسم بنجاح ✓');
      setEditingName(false);
    } catch {
      setNameMsg('فشل التحديث، حاول مرة أخرى');
    }
    setNameSaving(false);
    setTimeout(() => setNameMsg(''), 3000);
  };

  const handleSaveNameEn = async () => {
    const value = newNameEn.trim();
    if (!value) return;
    try {
      await mysqlAuth.updateProfile(undefined, value);
      await refreshMySubscriber();
      setNameEnMsg('Saved ✓');
    } catch {
      setNameEnMsg('Save failed — try again');
    }
    setTimeout(() => setNameEnMsg(''), 3000);
  };

  const handleChangePassword = async () => {
    if (pwNew.length < 8) { setPwMsg('كلمة المرور لازم تكون 8 حروف على الأقل'); return; }
    if (pwNew !== pwConfirm) { setPwMsg('كلمتا المرور غير متطابقتين'); return; }
    setPwSaving(true);
    try {
      await mysqlAuth.updatePassword(pwCurrent, pwNew);
      setPwMsg('تم تغيير كلمة المرور بنجاح ✓');
      setPwCurrent(''); setPwNew(''); setPwConfirm('');
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('Current password incorrect')) {
        setPwMsg('كلمة المرور الحالية غير صحيحة');
      } else {
        setPwMsg('فشل تغيير كلمة المرور، حاول مرة أخرى');
      }
    }
    setPwSaving(false);
    setTimeout(() => setPwMsg(''), 4000);
  };
  return {
    editingName, setEditingName, newName, setNewName, nameSaving, nameMsg, newNameEn, setNewNameEn, nameEnMsg,
    pwCurrent, setPwCurrent, pwNew, setPwNew, pwConfirm, setPwConfirm, pwSaving, pwMsg, showPw, setShowPw,
    handleSaveName, handleSaveNameEn, handleChangePassword,
  };
}
