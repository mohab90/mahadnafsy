import React from 'react';
import SecretRotationCard from '../../../../components/SecretRotationCard';

// ─── Sign-in code (the emailed code replaced the authenticator app) ───────
const Security2FASection: React.FC = () => (
  <div className="space-y-4" dir="rtl">
    <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-5">
      <p className="font-bold text-emerald-900">الدخول بكود على الإيميل</p>
      <p className="mt-1 text-sm text-gray-700">
        الحسابات المهمة (المدير والمدراء والحسابات والموارد البشرية وأي حساب معاه صلاحية مالية أو إدارة موظفين) بتدخل بكلمة المرور،
        وبعدها بيوصلها كود من 6 أرقام على إيميلها تكتبه علشان تفتح السيستم. مفيش تطبيق مصادقة ولا حاجة تفعّلها.
      </p>
      <p className="mt-2 text-xs text-gray-500">
        تحدد مين اللي عليه الكود من «لوحة الأمان ← سياسة MFA». لازم يكون للحساب إيميل مسجّل، والإيميل بتاعه شغّال.
      </p>
    </div>
    <SecretRotationCard />
  </div>
);

export default Security2FASection;
