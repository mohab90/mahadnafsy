import React, { useState, useEffect, useCallback } from 'react';
import { cairoDateOnly } from '../../../../shared/cairoDate';
import { confirmDialog } from '../../../../shared/ui/confirmDialog';
import {
  CheckSquare, Plus, X, Trash2, 
  User, Calendar, Check,
} from 'lucide-react';
import { useCrmData, useStaticData } from '../../../context/siteDataSlices';
import { mysqlAdmin } from '../../../lib/mysqlapi';
import {
  applyTaskFilters, departmentOptions, isOverdue, NO_FILTERS, quickCounts,
  type BoardTask as Task, type Column, type Priority, type QuickView, type TaskFilters,
} from './tasks-board/tasksBoardModel';

type NotifyFn = (type: 'success' | 'error' | 'info', text: string) => void;

const PRIORITY_CONFIG: Record<Priority, { label: string; color: string; bg: string; icon: string }> = {
  low:    { label: 'منخفضة', color: 'text-gray-500', bg: 'bg-gray-100', icon: '🔵' },
  medium: { label: 'متوسطة', color: 'text-yellow-600', bg: 'bg-yellow-50', icon: '🟡' },
  high:   { label: 'عالية',  color: 'text-orange-600', bg: 'bg-orange-50', icon: '🟠' },
  urgent: { label: 'عاجلة',  color: 'text-red-600', bg: 'bg-red-50', icon: '🔴' },
};

const COLUMNS: { key: Column; label: string; color: string; dotColor: string }[] = [
  { key: 'todo',       label: 'للتنفيذ',     color: 'border-gray-300',   dotColor: 'bg-gray-400' },
  { key: 'inprogress', label: 'جارٍ التنفيذ', color: 'border-blue-400',  dotColor: 'bg-blue-500' },
  { key: 'done',       label: 'مكتمل',        color: 'border-green-400', dotColor: 'bg-green-500' },
];

const TODAY = cairoDateOnly();
const QUICK_VIEWS: [QuickView, string][] = [['all', 'الكل'], ['mine', 'مهامي'], ['overdue', 'المتأخرة'], ['today', 'النهارده']];
/** The owner, the admin and the general manager see everyone's tasks; the server gives everyone else only the ones assigned to them (api/routes/campaigns.js taskManager). */
const SEES_EVERYONE = ['admin', 'owner', 'manager'];

interface Props { notify: NotifyFn; }

const TasksBoardTab: React.FC<Props> = ({ notify }) => {
  const { staffMembers, currentStaff } = useCrmData();
  const { isAdmin } = useStaticData();
  const seesEveryone = isAdmin || SEES_EVERYONE.includes(String(currentStaff?.role || '').toLowerCase());
  const myId = currentStaff?.id;
  const [tasks, setTasks] = useState<Task[]>([]);
  const [loading, setLoading] = useState(true);
  const [view, setView] = useState<'kanban' | 'list'>('kanban');
  const [addingColumn, setAddingColumn] = useState<Column | null>(null);
  const [filters, setFilters] = useState<TaskFilters>(NO_FILTERS);
  const setFilter = (patch: Partial<TaskFilters>) => setFilters(current => ({ ...current, ...patch }));
  const [draft, setDraft] = useState<Partial<Task>>({});

  const loadTasks = useCallback(async () => {
    setLoading(true);
    try {
      const rows = await mysqlAdmin.adminGet<Array<Record<string, unknown>>>('/admin/tasks');
      setTasks(rows.map((row) => ({
        id: String(row.id),
        title: String(row.title || ''),
        description: row.description ? String(row.description) : undefined,
        column: row.status === 'in_progress' ? 'inprogress' : row.status === 'done' ? 'done' : 'todo',
        priority: (row.priority || 'medium') as Priority,
        assigneeId: row.assigned_to ? String(row.assigned_to) : undefined,
        dueDate: row.due_date ? String(row.due_date).slice(0, 10) : undefined,
        createdAt: String(row.created_at || ''),
        completedAt: row.completed_at ? String(row.completed_at) : undefined,
      })));
    } catch {
      notify('error', 'تعذر تحميل المهام من السيرفر');
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => { void loadTasks(); }, [loadTasks]);

  const teamMembers = staffMembers.filter(s => s.status === 'active');
  const departments = departmentOptions(teamMembers);

  const addTask = useCallback(async () => {
    if (!draft.title?.trim()) { notify('error', 'اكتب عنوان المهمة'); return; }
    try {
      await mysqlAdmin.adminPost('/admin/tasks', {
        title: draft.title.trim(),
        description: draft.description || null,
        status: addingColumn === 'inprogress' ? 'in_progress' : addingColumn || 'todo',
        priority: draft.priority || 'medium',
        assigned_to: draft.assigneeId || null,
        due_date: draft.dueDate || null,
      });
      await loadTasks();
      setDraft({});
      setAddingColumn(null);
      notify('success', 'تمت إضافة المهمة');
    } catch {
      notify('error', 'فشل حفظ المهمة على السيرفر');
    }
  }, [draft, addingColumn, loadTasks, notify]);


  const deleteTask = useCallback(async (id: string) => {
    if (!await confirmDialog('حذف المهمة دي؟')) return;
    try {
      await mysqlAdmin.adminDelete(`/admin/tasks/${encodeURIComponent(id)}`);
      setTasks(prev => prev.filter(t => t.id !== id));
      notify('success', 'تم حذف المهمة');
    } catch {
      notify('error', 'فشل حذف المهمة');
    }
  }, [notify]);

  const moveTask = useCallback(async (id: string, col: Column) => {
    const task = tasks.find((item) => item.id === id);
    if (!task) return;
    try {
      await mysqlAdmin.adminPut(`/admin/tasks/${encodeURIComponent(id)}`, {
        title: task.title,
        description: task.description || null,
        assigned_to: task.assigneeId || null,
        priority: task.priority,
        status: col === 'inprogress' ? 'in_progress' : col,
        due_date: task.dueDate || null,
      });
      setTasks(prev => prev.map(item => item.id === id ? { ...item, column: col } : item));
    } catch {
      notify('error', 'فشل تحديث حالة المهمة');
    }
  }, [tasks, notify]);

  const context = { today: TODAY, myId, members: teamMembers };
  const filtered = applyTaskFilters(tasks, filters, context);
  // The quick views count what the other filters leave, so the number on a chip is what pressing it shows.
  const counts = quickCounts(applyTaskFilters(tasks, { ...filters, quick: 'all' }, context), context);

  const stats = {
    total: tasks.length,
    done: tasks.filter(t => t.column === 'done').length,
    inprogress: tasks.filter(t => t.column === 'inprogress').length,
    overdue: tasks.filter(t => isOverdue(t, TODAY)).length,
    urgent: tasks.filter(t => t.priority === 'urgent' && t.column !== 'done').length,
  };

  return (
    <div className="space-y-5" dir="rtl">
      {loading && (
        <div className="flex items-center justify-center py-12 text-gray-400">
          <div className="w-6 h-6 border-2 border-indigo-400 border-t-transparent rounded-full animate-spin mr-3" />
          جاري تحميل المهام...
        </div>
      )}
      {!loading && (<>
      <div className="bg-gradient-to-l from-violet-700 to-indigo-600 rounded-2xl p-5 text-white">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold flex items-center gap-2"><CheckSquare size={22} /> لوحة المهام</h2>
            <p className="text-indigo-200 text-sm mt-0.5">{seesEveryone ? 'تتبع وإدارة مهام الفريق بنظام Kanban' : 'مهامك إنت — اللي اتسندت ليك'}</p>
          </div>
          <div className="flex gap-2">
            {(['kanban','list'] as const).map(v => (
              <button key={v} onClick={() => setView(v)}
                className={`px-3 py-1.5 rounded-lg text-sm font-medium transition-colors ${view === v ? 'bg-white text-indigo-700' : 'bg-white/15 text-white hover:bg-white/25'}`}>
                {v === 'kanban' ? '📋 كانبان' : '📄 قائمة'}
              </button>
            ))}
          </div>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-5 gap-3 mt-4">
          {[
            { label: 'إجمالي المهام', value: stats.total, bg: 'bg-white/15' },
            { label: 'جارٍ التنفيذ', value: stats.inprogress, bg: 'bg-blue-500/30' },
            { label: 'مكتملة', value: stats.done, bg: 'bg-green-500/30' },
            { label: 'متأخرة', value: stats.overdue, bg: stats.overdue > 0 ? 'bg-red-500/30' : 'bg-white/10' },
            { label: 'عاجلة', value: stats.urgent, bg: stats.urgent > 0 ? 'bg-orange-500/30' : 'bg-white/10' },
          ].map(s => (
            <div key={s.label} className={`${s.bg} rounded-xl p-3 text-center`}>
              <div className="text-2xl font-black">{s.value}</div>
              <div className="text-xs text-indigo-200 mt-0.5">{s.label}</div>
            </div>
          ))}
        </div>
      </div>

      {/* Quick views */}
      <div className="flex flex-wrap items-center gap-2">
        {QUICK_VIEWS.filter(([key]) => key !== 'mine' || (seesEveryone && myId)).map(([key, label]) => (
          <button key={key} type="button" onClick={() => setFilter({ quick: key })} aria-pressed={filters.quick === key}
            className={`rounded-full px-3 py-1.5 text-xs font-bold transition ${filters.quick === key ? 'bg-indigo-600 text-white' : key === 'overdue' && counts.overdue > 0 ? 'bg-red-50 text-red-600 hover:bg-red-100' : 'bg-gray-100 text-gray-600 hover:bg-gray-200'}`}>
            {label} <span className="opacity-70">({counts[key]})</span>
          </button>
        ))}
        <input autoComplete="off" type="search" value={filters.search} onChange={e => setFilter({ search: e.target.value })} placeholder="ابحث في المهام..." aria-label="بحث في المهام"
          className="mr-auto min-w-[10rem] flex-1 sm:flex-none sm:w-56 border border-gray-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400" />
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-3 items-center">
        <select value={filters.priority} onChange={e => setFilter({ priority: e.target.value as Priority | 'all' })} aria-label="الأولوية"
          className="border border-gray-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400">
          <option value="all">كل الأولويات</option>
          {Object.entries(PRIORITY_CONFIG).map(([k, v]) => (
            <option key={k} value={k}>{v.icon} {v.label}</option>
          ))}
        </select>
        {seesEveryone && (<>
          <select value={filters.department} onChange={e => setFilter({ department: e.target.value })} aria-label="القسم"
            className="border border-gray-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400">
            <option value="all">كل الأقسام</option>
            {departments.map(name => <option key={name} value={name}>{name}</option>)}
          </select>
          <select value={filters.assignee} onChange={e => setFilter({ assignee: e.target.value })} aria-label="الموظف"
            className="border border-gray-300 rounded-xl px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-indigo-400">
            <option value="all">كل الموظفين</option>
            {teamMembers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
        </>)}
        {JSON.stringify(filters) !== JSON.stringify(NO_FILTERS) && (
          <button onClick={() => setFilters(NO_FILTERS)}
            className="text-xs text-rose-500 hover:text-rose-700 flex items-center gap-1">
            <X size={12} /> مسح التصفية
          </button>
        )}
        <span className="text-xs text-gray-400 mr-auto">{filtered.length} مهمة</span>
      </div>

      {/* Kanban View */}
      {view === 'kanban' && (
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {COLUMNS.map(col => {
            const colTasks = filtered.filter(t => t.column === col.key);
            return (
              <div key={col.key} className={`bg-gray-50 rounded-2xl border-t-4 ${col.color} p-3 space-y-3 min-h-[200px]`}>
                {/* Column header */}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <div className={`w-2.5 h-2.5 rounded-full ${col.dotColor}`} />
                    <span className="font-bold text-gray-700 text-sm">{col.label}</span>
                    <span className="text-xs bg-gray-200 text-gray-600 rounded-full px-1.5 py-0.5">{colTasks.length}</span>
                  </div>
                  <button onClick={() => { setAddingColumn(col.key); setDraft({ priority: 'medium' }); }} aria-label="إضافة مهمة"
                    className="w-6 h-6 rounded-lg bg-gray-200 hover:bg-gray-300 flex items-center justify-center text-gray-600 transition-colors">
                    <Plus size={13} />
                  </button>
                </div>

                {/* Add form */}
                {addingColumn === col.key && (
                  <div className="bg-white rounded-xl p-3 border border-indigo-200 shadow-sm space-y-2">
                    <input
                      autoFocus
                      value={draft.title || ''}
                      onChange={e => setDraft(p => ({ ...p, title: e.target.value }))}
                      onKeyDown={e => { if (e.key === 'Enter') addTask(); if (e.key === 'Escape') { setAddingColumn(null); setDraft({}); } }}
                      placeholder="عنوان المهمة..."
                      className="w-full text-sm border border-gray-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-400"
                    />
                    <textarea
                      value={draft.description || ''}
                      onChange={e => setDraft(p => ({ ...p, description: e.target.value }))}
                      placeholder="وصف (اختياري)..."
                      rows={2}
                      className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-400 resize-none"
                    />
                    <div className="grid grid-cols-2 gap-2">
                      <select value={draft.priority || 'medium'} onChange={e => setDraft(p => ({ ...p, priority: e.target.value as Priority }))}
                        className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 focus:outline-none">
                        {Object.entries(PRIORITY_CONFIG).map(([k, v]) => <option key={k} value={k}>{v.icon} {v.label}</option>)}
                      </select>
                      {seesEveryone && (
                        <select value={draft.assigneeId || ''} onChange={e => setDraft(p => ({ ...p, assigneeId: e.target.value || undefined }))}
                          className="text-xs border border-gray-200 rounded-lg px-2 py-1.5 focus:outline-none">
                          <option value="">— مسؤول —</option>
                          {teamMembers.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
                        </select>
                      )}
                    </div>
                    <input type="date" value={draft.dueDate || ''} onChange={e => setDraft(p => ({ ...p, dueDate: e.target.value }))}
                      className="w-full text-xs border border-gray-200 rounded-lg px-2 py-1.5 focus:outline-none" />
                    <div className="flex gap-2">
                      <button onClick={addTask} className="flex-1 bg-indigo-600 text-white text-xs py-1.5 rounded-lg hover:bg-indigo-700 font-medium">إضافة</button>
                      <button onClick={() => { setAddingColumn(null); setDraft({}); }} className="flex-1 bg-gray-100 text-gray-600 text-xs py-1.5 rounded-lg hover:bg-gray-200">إلغاء</button>
                    </div>
                  </div>
                )}

                {/* Tasks */}
                {colTasks.length === 0 && addingColumn !== col.key && (
                  <p className="text-center text-gray-400 text-xs py-8">لا مهام هنا</p>
                )}
                {colTasks.map(task => {
                  const assignee = teamMembers.find(s => s.id === task.assigneeId);
                  const late = isOverdue(task, TODAY);
                  const p = PRIORITY_CONFIG[task.priority];
                  return (
                    <div key={task.id} className={`bg-white rounded-xl border p-3 shadow-sm space-y-2 ${late ? 'border-red-200' : 'border-gray-100'}`}>
                      <div className="flex items-start gap-2">
                        <button onClick={() => moveTask(task.id, task.column === 'done' ? 'inprogress' : 'done')}
                          className={`mt-0.5 shrink-0 w-4 h-4 rounded border-2 flex items-center justify-center transition-colors ${task.column === 'done' ? 'bg-green-500 border-green-500 text-white' : 'border-gray-300 hover:border-green-400'}`}>
                          {task.column === 'done' && <Check size={10} />}
                        </button>
                        <p className={`text-sm font-medium flex-1 ${task.column === 'done' ? 'line-through text-gray-400' : 'text-gray-800'}`}>{task.title}</p>
                        <button type="button" onClick={() => deleteTask(task.id)} title="حذف المهمة" aria-label="حذف المهمة"
                          className="-m-1 p-1 rounded-md text-gray-400 hover:text-red-500 hover:bg-red-50 shrink-0">
                          <Trash2 size={14} />
                        </button>
                      </div>
                      {task.description && <p className="text-xs text-gray-500 pr-6">{task.description}</p>}
                      <div className="flex flex-wrap items-center gap-1.5 pr-6">
                        <span className={`text-xs px-1.5 py-0.5 rounded-full ${p.bg} ${p.color}`}>{p.icon} {p.label}</span>
                        {assignee && (
                          <span className="text-xs bg-indigo-50 text-indigo-600 px-1.5 py-0.5 rounded-full flex items-center gap-0.5">
                            <User size={9} /> <span className="truncate max-w-[9rem]">{assignee.name}</span>
                          </span>
                        )}
                        {task.dueDate && (
                          <span className={`text-xs px-1.5 py-0.5 rounded-full flex items-center gap-0.5 ${late ? 'bg-red-50 text-red-600' : 'bg-gray-50 text-gray-500'}`}>
                            <Calendar size={9} /> {task.dueDate}
                          </span>
                        )}
                      </div>
                      {/* Move buttons */}
                      <div className="flex gap-1 pr-6">
                        {COLUMNS.filter(c => c.key !== col.key).map(c => (
                          <button key={c.key} onClick={() => moveTask(task.id, c.key)}
                            className="text-xs text-gray-400 hover:text-indigo-600 hover:bg-indigo-50 px-1.5 py-0.5 rounded transition-colors">
                            → {c.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })}
        </div>
      )}

      {/* List View */}
      {view === 'list' && (
        <div className="bg-white border border-gray-200 rounded-2xl shadow-sm overflow-hidden">
          <div className="px-4 py-3 border-b border-gray-100 flex items-center justify-between">
            <h3 className="font-bold text-gray-800">جميع المهام</h3>
            <button onClick={() => { setAddingColumn('todo'); setDraft({ priority: 'medium' }); setView('kanban'); }}
              className="flex items-center gap-1.5 text-sm text-indigo-600 hover:text-indigo-800">
              <Plus size={14} /> مهمة جديدة
            </button>
          </div>
          <div className="divide-y divide-gray-50">
            {filtered.length === 0 ? (
              <div className="py-16 text-center text-gray-400">
                <CheckSquare size={40} className="mx-auto mb-3 opacity-30" />
                <p>لا مهام بعد</p>
              </div>
            ) : filtered.map(task => {
              const assignee = teamMembers.find(s => s.id === task.assigneeId);
              const col = COLUMNS.find(c => c.key === task.column)!;
              const p = PRIORITY_CONFIG[task.priority];
              const late = isOverdue(task, TODAY);
              return (
                <div key={task.id} className={`px-4 py-3 flex items-center gap-3 hover:bg-gray-50 ${late ? 'bg-red-50/50' : ''}`}>
                  <button onClick={() => moveTask(task.id, task.column === 'done' ? 'todo' : 'done')}
                    className={`shrink-0 w-5 h-5 rounded border-2 flex items-center justify-center ${task.column === 'done' ? 'bg-green-500 border-green-500 text-white' : 'border-gray-300 hover:border-green-400'}`}>
                    {task.column === 'done' && <Check size={11} />}
                  </button>
                  <div className="flex-1 min-w-0">
                    <p className={`text-sm font-medium ${task.column === 'done' ? 'line-through text-gray-400' : 'text-gray-800'}`}>{task.title}</p>
                    {task.description && <p className="text-xs text-gray-400 truncate">{task.description}</p>}
                  </div>
                  <div className="flex items-center gap-2 text-xs shrink-0">
                    <span className={`px-2 py-0.5 rounded-full ${p.bg} ${p.color}`}>{p.icon} {p.label}</span>
                    <span className={`px-2 py-0.5 rounded-full font-medium ${col.dotColor.replace('bg-', 'bg-').replace('-500', '-100')} text-gray-600`}>{col.label}</span>
                    {assignee && <span className="text-gray-400 truncate max-w-[9rem]">{assignee.name}</span>}
                    {task.dueDate && <span className={late ? 'text-red-500 font-bold' : 'text-gray-400'}>{task.dueDate}</span>}
                    <button onClick={() => deleteTask(task.id)} className="text-gray-300 hover:text-red-400 mr-1"><Trash2 size={13} /></button>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
      </>)}
    </div>
  );
};

export default TasksBoardTab;
