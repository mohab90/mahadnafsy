/** What an open tab shows once the server says its account is not a working employee's any more (api/middleware/auth.js STAFF_REQUIRED). */
export function AccountStopped({ onSignIn }: { onSignIn: () => void }) {
  return (
    <div className="min-h-screen flex flex-col items-center justify-center gap-4 p-6 text-center" dir="rtl">
      <h1 className="text-xl font-bold text-gray-800">حسابك اتوقف على السيستم</h1>
      <p className="max-w-md text-sm leading-7 text-gray-600">
        الحساب ده متوقف أو مش مسجل كموظف في معهد الدراسات النفسية. لو ده بالغلط كلّم الإدارة.
      </p>
      <button type="button" onClick={onSignIn} className="rounded-xl bg-primary-600 px-5 py-2.5 text-sm font-bold text-white">
        دخول بحساب تاني
      </button>
    </div>
  );
}
