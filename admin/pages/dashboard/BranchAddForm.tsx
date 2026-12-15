import React from 'react';
import { X } from 'lucide-react';
import { mysqlAdmin } from '../../lib/mysqlapi';
import { confirmDialog } from '../../../shared/ui/confirmDialog';
import { useToast } from '../../../shared/ui/Toast';
import { arabicReason } from '../../lib/apiErrorText';

export type BranchRoom = { name: string; capacity: number };
export type BranchEntry = { id: string; label: string; rooms?: BranchRoom[] };
/** A row of physical_classrooms, which is where rooms actually live. */
type ClassroomRow = { id: string; name: string; capacity: number; branch_id?: string | null };

export function BranchAddForm({ instituteBranches, setContentValue }: {
  instituteBranches: BranchEntry[];
  setContentValue: (key: string, value: string) => Promise<boolean>;
}) {
  const [newBranchId, setNewBranchId] = React.useState('');
  const [newBranchLabel, setNewBranchLabel] = React.useState('');
  const [expandedBranchId, setExpandedBranchId] = React.useState<string>('');
  const [newRoomName, setNewRoomName] = React.useState('');
  const [newRoomCapacity, setNewRoomCapacity] = React.useState('');
  const toast = useToast();

  // Rooms live in physical_classrooms, which carries a branch_id. The ids in the
  // two places are spelt differently in places — 'daqqi' against 'branch-daqqi'
  // — so they are compared on their bare form.
  const bareBranchId = (value?: string | null) =>
    String(value || '').toLowerCase().replace(/^branch[-_]/, '').replace(/[-\s]/g, '_');

  const [classrooms, setClassrooms] = React.useState<ClassroomRow[]>([]);
  const reloadClassrooms = React.useCallback(async () => {
    try {
      const rows = await mysqlAdmin.adminGet<ClassroomRow[]>('/admin/dokki/classrooms');
      setClassrooms(Array.isArray(rows) ? rows : []);
    } catch {
      setClassrooms([]);
    }
  }, []);
  React.useEffect(() => { void reloadClassrooms(); }, [reloadClassrooms]);

  const roomsOf = (branchId: string) =>
    classrooms.filter(room => bareBranchId(room.branch_id) === bareBranchId(branchId));

  // Adding or removing a room says whether it worked (QA 65: both failed without a word).
  const addRoom = async (branchId: string, name: string, capacity: number) => {
    try {
      await mysqlAdmin.saveDokkiClassroom({
        name, capacity: Math.max(1, capacity || 1), branch_id: branchId,
      } as unknown as Record<string, unknown>);
      toast.show(`اتضافت القاعة «${name}»`);
    } catch (error) { toast.show(arabicReason(error, 'تعذّر إضافة القاعة'), 'error'); }
    await reloadClassrooms();
  };

  // The upsert deactivates rather than deletes, so a room that has bookings
  // against it keeps its history.
  const removeRoom = async (room: ClassroomRow) => {
    if (!await confirmDialog(`شيل القاعة «${room.name}»؟`)) return;
    try {
      await mysqlAdmin.saveDokkiClassroom({
        id: room.id, name: room.name, capacity: room.capacity,
        branch_id: room.branch_id, is_active: 0,
      } as unknown as Record<string, unknown>);
      toast.show(`اتشالت القاعة «${room.name}»`);
    } catch (error) { toast.show(arabicReason(error, 'تعذّر شيل القاعة'), 'error'); }
    await reloadClassrooms();
  };
  const saveBranches = (list: BranchEntry[]) => {
    setContentValue('institute.branches', JSON.stringify(list, null, 2));
  };
  return (
    <>
      <div className="flex flex-wrap gap-2 mb-3">
        <input
          value={newBranchId}
          onChange={(e) => setNewBranchId(e.target.value)}
          placeholder="كود الفرع (online-egypt)"
          className="flex-1 min-w-[140px] border border-gray-300 rounded-xl px-3 py-2 text-sm"
          dir="ltr"
        />
        <input
          value={newBranchLabel}
          onChange={(e) => setNewBranchLabel(e.target.value)}
          placeholder="اسم الفرع (أونلاين عن بعد)"
          className="flex-1 min-w-[140px] border border-gray-300 rounded-xl px-3 py-2 text-sm"
        />
        <button
          type="button"
          onClick={() => {
            if (!newBranchId.trim() || !newBranchLabel.trim()) return;
            if (instituteBranches.some(b => b.id === newBranchId.trim())) return;
            saveBranches([...instituteBranches, { id: newBranchId.trim(), label: newBranchLabel.trim(), rooms: [] }]);
            setNewBranchId('');
            setNewBranchLabel('');
          }}
          className="px-4 py-2 rounded-lg bg-primary-600 text-white text-sm font-bold"
        >
          إضافة
        </button>
      </div>
      <div className="space-y-2">
        {instituteBranches.map((b, i) => {
          const isExpanded = expandedBranchId === b.id;
          const rooms = roomsOf(b.id);
          return (
            <div key={b.id} className="border border-gray-200 rounded-xl overflow-hidden">
              <div className="flex items-center justify-between bg-gray-50 px-3 py-2">
                <button type="button" onClick={() => setExpandedBranchId(isExpanded ? '' : b.id)} className="flex items-center gap-2 flex-1 text-right">
                  <span className="font-semibold text-gray-800 text-sm">{b.label}</span>
                  {rooms.length > 0 && <span className="text-[10px] bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded font-bold">{rooms.length} قاعة</span>}
                  <span className="mr-auto text-gray-400 text-xs">{isExpanded ? '▲' : '▼'}</span>
                </button>
                <div className="flex gap-1 mr-2">
                  {i > 0 && <button type="button" onClick={() => { const l=[...instituteBranches]; [l[i-1],l[i]]=[l[i],l[i-1]]; saveBranches(l); }} className="p-1.5 rounded hover:bg-gray-200 text-gray-500 text-xs">↑</button>}
                  {i < instituteBranches.length - 1 && <button type="button" onClick={() => { const l=[...instituteBranches]; [l[i],l[i+1]]=[l[i+1],l[i]]; saveBranches(l); }} className="p-1.5 rounded hover:bg-gray-200 text-gray-500 text-xs">↓</button>}
                  <button type="button" onClick={() => saveBranches(instituteBranches.filter((_,j) => j !== i))} className="p-1.5 rounded hover:bg-red-100 text-red-600">
                    <X size={14}/>
                  </button>
                </div>
              </div>
              {isExpanded && (
                <div className="px-3 py-3 bg-white border-t border-gray-100">
                  <p className="text-xs font-bold text-gray-600 mb-2">قاعات التدريب</p>
                  {rooms.length > 0 && (
                    <div className="space-y-1 mb-3">
                      {rooms.map((room, ri) => (
                        <div key={ri} className="flex items-center gap-2 bg-gray-50 rounded-lg px-2 py-1.5">
                          <span className="text-sm font-semibold text-gray-800 flex-1">{room.name}</span>
                          {room.capacity > 0 && <span className="text-xs text-gray-500">{room.capacity} فرد</span>}
                          <button type="button" onClick={() => { void removeRoom(room); }}
                            className="p-1 rounded hover:bg-red-100 text-red-500"><X size={12}/></button>
                        </div>
                      ))}
                    </div>
                  )}
                  <div className="flex gap-2">
                    <input
                      value={newRoomName}
                      onChange={e => setNewRoomName(e.target.value)}
                      placeholder="اسم القاعة"
                      className="flex-1 border border-gray-300 rounded-lg px-2 py-1.5 text-sm"
                    />
                    <input
                      value={newRoomCapacity}
                      onChange={e => setNewRoomCapacity(e.target.value)}
                      placeholder="السعة"
                      type="number"
                      min="0"
                      className="w-20 border border-gray-300 rounded-lg px-2 py-1.5 text-sm"
                    />
                    <button type="button" onClick={() => {
                      if (!newRoomName.trim()) return;
                      void addRoom(b.id, newRoomName.trim(), Number(newRoomCapacity) || 0);
                      setNewRoomName('');
                      setNewRoomCapacity('');
                    }} className="px-3 py-1.5 rounded-lg bg-blue-600 text-white text-sm font-bold">إضافة</button>
                  </div>
                </div>
              )}
            </div>
          );
        })}
        {instituteBranches.length === 0 && <p className="text-sm text-gray-400">لا توجد فروع بعد. أضف فرعاً ليظهر في نماذج التسجيل.</p>}
      </div>
    </>
  );
}

// ── Module-level constants (no component state dependency) ─────────────────
