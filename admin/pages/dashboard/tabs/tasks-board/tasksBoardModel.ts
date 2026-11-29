import { departmentOfRole, departmentRank } from '../../../../../shared/staffDepartment';

export type Priority = 'low' | 'medium' | 'high' | 'urgent';
export type Column = 'todo' | 'inprogress' | 'done';

export interface BoardTask {
  id: string;
  title: string;
  description?: string;
  column: Column;
  priority: Priority;
  assigneeId?: string;
  dueDate?: string;
  createdAt: string;
  completedAt?: string;
}

/** The quick views above the board: everything, the viewer's own, what is late, what is due today. */
export type QuickView = 'all' | 'mine' | 'overdue' | 'today';

export interface TaskFilters {
  priority: Priority | 'all';
  assignee: string;
  department: string;
  quick: QuickView;
  search: string;
}

export const NO_FILTERS: TaskFilters = { priority: 'all', assignee: 'all', department: 'all', quick: 'all', search: '' };

type Member = { id: string; role?: string; department?: string | null };

/** The department an employee sits in: the one HR named, else the one their job says (shared/staffDepartment.ts). */
export const departmentOfMember = (member: Member) => String(member.department || '').trim() || departmentOfRole(member.role);

/** The departments of these employees, in the order the directory lists them. */
export function departmentOptions(members: Member[]): string[] {
  // Not the Tagamoa branch: it is stopped and is offered nowhere (the owner, 26 Nov 2026).
  return [...new Set(members.map(departmentOfMember))].filter(department => department !== 'التجمع').sort((a, b) => departmentRank(a) - departmentRank(b) || a.localeCompare(b, 'ar'));
}

const isOpen = (task: BoardTask) => task.column !== 'done';
export const isOverdue = (task: BoardTask, today: string) => Boolean(task.dueDate) && String(task.dueDate) < today && isOpen(task);
const isDueToday = (task: BoardTask, today: string) => task.dueDate === today && isOpen(task);

/** The tasks the filters leave in: priority, employee, the employee's department, a quick view and a word of the title or description. */
export function applyTaskFilters(tasks: BoardTask[], filters: TaskFilters, context: { today: string; myId?: string; members: Member[] }): BoardTask[] {
  const departmentById = new Map(context.members.map(member => [member.id, departmentOfMember(member)]));
  const word = filters.search.trim().toLowerCase();
  return tasks.filter(task => {
    if (filters.priority !== 'all' && task.priority !== filters.priority) return false;
    if (filters.assignee !== 'all' && task.assigneeId !== filters.assignee) return false;
    if (filters.department !== 'all' && departmentById.get(task.assigneeId || '') !== filters.department) return false;
    if (filters.quick === 'mine' && task.assigneeId !== context.myId) return false;
    if (filters.quick === 'overdue' && !isOverdue(task, context.today)) return false;
    if (filters.quick === 'today' && !isDueToday(task, context.today)) return false;
    if (word && !`${task.title} ${task.description || ''}`.toLowerCase().includes(word)) return false;
    return true;
  });
}

/** How many tasks each quick view holds, over the tasks the other filters leave. */
export function quickCounts(tasks: BoardTask[], context: { today: string; myId?: string }): Record<QuickView, number> {
  return {
    all: tasks.length,
    mine: tasks.filter(task => task.assigneeId === context.myId).length,
    overdue: tasks.filter(task => isOverdue(task, context.today)).length,
    today: tasks.filter(task => isDueToday(task, context.today)).length,
  };
}
