import { useEffect, useState } from 'react';
import { mysqlClient } from '../../lib/mysqlapi';

/** The customer's own referral code and what it earned, read once their record is known. */
export function useReferralCode(authUid: string | undefined, mySubscriberId: string | null | undefined, hasRecord: () => boolean) {
  const [referralCode, setReferralCode] = useState<string | null>(null);
  const [referralStats, setReferralStats] = useState<{ uses: number; earnings: number } | null>(null);
  const [referralCopied, setReferralCopied] = useState(false);
  useEffect(() => {
    if (!authUid) return;
    // only for non-admin subscribers
    if (!hasRecord()) return;
    mysqlClient.getMyReferralCode().then(r => {
      setReferralCode(r.code);
      setReferralStats({ uses: r.uses, earnings: r.earnings });
    }).catch(() => {});
    // One referral-code fetch per signed-in customer, once their record is
    // known. Keyed on the uid alone it ran before the record had loaded on a
    // direct visit to /my-account, found nothing, and never ran again — the
    // referral tab stayed empty. subscribers itself is not a dependency: every
    // list refresh would re-request the code.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [authUid, mySubscriberId]);

  return { referralCode, referralStats, referralCopied, setReferralCopied };
}
