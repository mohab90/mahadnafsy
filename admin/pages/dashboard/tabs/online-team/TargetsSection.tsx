// «الأهداف»: the month's targets of the two teams, read as progress or edited in place (the managers of the sales team save them), and the teams' totals.
import { Edit2, Monitor, Save, Target, Trophy, Wallet, X } from 'lucide-react';
import { ProgressBar } from './TeamBits';
import { fmtMoney, medal, pct, type CollectionStat, type OnlineStat, type StaffTargets, type TeamMember } from './onlineTeamModel';

type Props = {
  month: string; canManageTargets: boolean; editMode: boolean;
  onStartEdit: () => void; onSave: () => void; onCancel: () => void;
  editingTargets: StaffTargets; onTarget: (staffId: string, value: number) => void;
  onlineStats: OnlineStat<TeamMember>[]; collectionStats: CollectionStat<TeamMember>[];
};

const initials = (name: string) => name.slice(0, 2);

export function TargetsSection({ month, canManageTargets, editMode, onStartEdit, onSave, onCancel, editingTargets, onTarget, onlineStats, collectionStats }: Props) {
  const onlineTarget = onlineStats.reduce((s, x) => s + (x.target || 0), 0);
  const collectionTarget = collectionStats.reduce((s, x) => s + (x.target || 0), 0);
  return (
    <div className="space-y-5">
      {/* Header with edit toggle */}
      <div className="bg-gradient-to-l from-teal-50 to-cyan-50 border border-teal-200 rounded-2xl p-5">
        <div className="flex items-center justify-between mb-1">
          <h3 className="font-bold text-gray-800 flex items-center gap-2">
            <Target size={18} className="text-teal-600" /> الأهداف الشهرية — {month}
          </h3>
          {!canManageTargets ? null : !editMode ? (
            <button onClick={onStartEdit}
              className="flex items-center gap-1.5 px-3 py-1.5 bg-teal-600 text-white rounded-lg text-sm hover:bg-teal-700 transition-colors">
              <Edit2 size={13} /> تعديل الأهداف
            </button>
          ) : (
            <div className="flex gap-2">
              <button onClick={onSave}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-green-600 text-white rounded-lg text-sm hover:bg-green-700 transition-colors">
                <Save size={13} /> حفظ
              </button>
              <button onClick={onCancel}
                className="flex items-center gap-1.5 px-3 py-1.5 bg-gray-200 text-gray-700 rounded-lg text-sm hover:bg-gray-300 transition-colors">
                <X size={13} /> إلغاء
              </button>
            </div>
          )}
        </div>
        <p className="text-xs text-gray-400">
          اضبط الأهداف الشهرية لكل موظف — تُحفظ لكل مؤسسة في قاعدة البيانات
        </p>
      </div>

      {/* Online team targets */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100 flex items-center gap-2">
          <Monitor size={16} className="text-teal-500" />
          <h4 className="font-bold text-gray-700">فريق الأونلاين — هدف: عدد العملاء المسؤول عنهم</h4>
        </div>
        <div className="divide-y divide-gray-50">
          {onlineStats.length === 0
            ? <p className="p-6 text-center text-gray-400 text-sm">لا يوجد أعضاء</p>
            : onlineStats.map((stat, idx) => {
              const progress = stat.target > 0 ? pct(stat.subsCount, stat.target) : 0;
              const achieved = stat.target > 0 && progress >= 100;
              return (
                <div key={stat.staff.id} className="px-5 py-4">
                  <div className="flex items-center gap-3">
                    <span className="text-sm w-5 text-center">{medal(idx)}</span>
                    <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-teal-500 to-cyan-500 text-white flex items-center justify-center text-xs font-bold shrink-0">
                      {initials(stat.staff.name)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-medium text-gray-800 text-sm">{stat.staff.name}</span>
                        {achieved && <span className="text-xs bg-green-100 text-green-600 px-2 py-0.5 rounded-full flex items-center gap-0.5"><Trophy size={9} /> أنجز</span>}
                      </div>
                      {editMode ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="number" min={0}
                            value={editingTargets[stat.staff.id] || ''}
                            onChange={e => onTarget(stat.staff.id, Number(e.target.value))}
                            placeholder="الهدف (عميل)"
                            className="border border-gray-300 rounded-lg px-2 py-1 text-sm w-32 focus:outline-none focus:ring-2 focus:ring-teal-500"
                          />
                          <span className="text-xs text-gray-400">عميل / شهر</span>
                        </div>
                      ) : (
                        <>
                          <ProgressBar value={stat.subsCount} max={stat.target || 1} color="bg-teal-400" height="h-2.5" />
                          <div className="flex justify-between text-xs text-gray-400 mt-0.5">
                            <span>{stat.subsCount} عميل</span>
                            <span>هدف: {stat.target || '—'}</span>
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
        </div>
      </div>

      {/* Collection team targets */}
      <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
        <div className="px-5 py-4 border-b border-gray-100 flex items-center gap-2">
          <Wallet size={16} className="text-cyan-500" />
          <h4 className="font-bold text-gray-700">فريق التحصيل — هدف: مبلغ التحصيل (ج)</h4>
        </div>
        <div className="divide-y divide-gray-50">
          {collectionStats.length === 0
            ? <p className="p-6 text-center text-gray-400 text-sm">لا يوجد أعضاء</p>
            : collectionStats.map((stat, idx) => {
              const progress = stat.target > 0 ? pct(stat.collected, stat.target) : 0;
              const achieved = stat.target > 0 && progress >= 100;
              return (
                <div key={stat.staff.id} className="px-5 py-4">
                  <div className="flex items-center gap-3">
                    <span className="text-sm w-5 text-center">{medal(idx)}</span>
                    <div className="w-9 h-9 rounded-lg bg-gradient-to-br from-cyan-500 to-blue-500 text-white flex items-center justify-center text-xs font-bold shrink-0">
                      {initials(stat.staff.name)}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between mb-1">
                        <span className="font-medium text-gray-800 text-sm">{stat.staff.name}</span>
                        <div className="flex items-center gap-2">
                          {achieved && <span className="text-xs bg-green-100 text-green-600 px-2 py-0.5 rounded-full flex items-center gap-0.5"><Trophy size={9} /> أنجز</span>}
                          {stat.staff.commissionRate && <span className="text-xs text-gray-400">{stat.staff.commissionRate}% عمولة</span>}
                        </div>
                      </div>
                      {editMode ? (
                        <div className="flex items-center gap-2">
                          <input
                            type="number" min={0}
                            value={editingTargets[stat.staff.id] || ''}
                            onChange={e => onTarget(stat.staff.id, Number(e.target.value))}
                            placeholder="الهدف (ج)"
                            className="border border-gray-300 rounded-lg px-2 py-1 text-sm w-36 focus:outline-none focus:ring-2 focus:ring-cyan-500"
                          />
                          <span className="text-xs text-gray-400">جنيه / شهر</span>
                        </div>
                      ) : (
                        <>
                          <ProgressBar value={stat.collected} max={stat.target || 1} color="bg-cyan-400" height="h-2.5" />
                          <div className="flex justify-between text-xs text-gray-400 mt-0.5">
                            <span className="text-green-600">{fmtMoney(stat.collected)} ج محصل</span>
                            <span>هدف: {stat.target ? fmtMoney(stat.target) : '—'} ج</span>
                          </div>
                          {stat.staff.commissionRate && stat.target > 0 && (
                            <div className="text-xs text-green-600 mt-0.5">
                              عمولة متوقعة: {fmtMoney(Math.round(stat.collected * (stat.staff.commissionRate / 100)))} ج
                            </div>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
        </div>
      </div>

      {/* Team totals */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="bg-teal-50 border border-teal-200 rounded-2xl p-4 text-center">
          <div className="text-3xl font-black text-teal-700">{onlineStats.reduce((s, x) => s + x.subsCount, 0)}</div>
          <div className="text-sm text-teal-500 mt-1">إجمالي عملاء فريق الأونلاين</div>
          <div className="text-xs text-gray-400">من {onlineTarget || '—'} هدف</div>
        </div>
        <div className="bg-cyan-50 border border-cyan-200 rounded-2xl p-4 text-center">
          <div className="text-3xl font-black text-cyan-700">{fmtMoney(collectionStats.reduce((s, x) => s + x.collected, 0))} ج</div>
          <div className="text-sm text-cyan-500 mt-1">إجمالي تحصيل الفريق</div>
          <div className="text-xs text-gray-400">من {collectionTarget ? `${fmtMoney(collectionTarget)} ج` : '—'} هدف</div>
        </div>
      </div>
    </div>
  );
}
