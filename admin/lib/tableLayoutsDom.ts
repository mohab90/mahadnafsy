/**
 * «مقاسات الأعمدة» on the tables of a screen: the sizes the management approved are applied to every table under `root`, and the management
 * (only) can change them — a button on the screen starts the editing, each table gets resize handles and a toolbar, «اعتماد» saves its sizes
 * for everybody and «إعادة الضبط» removes them.
 *
 * The tables are React's and there are about a hundred of them, none from a shared component, so nothing here rewrites one: it reads the header,
 * sets inline widths (a <col> of the table's own, or one it adds and marks), and puts everything it draws — the button, the toolbars, the handles —
 * in a layer of its own outside React's tree. A throttled MutationObserver puts the widths back after a screen re-renders; it writes only what
 * differs, so it cannot feed itself. Phones are left to lib/mobileTables.ts, and the layer is not printed (index.css).
 * The rules of naming and of widths are in lib/tableLayoutModel.ts.
 */
import {
  MAX_COLUMNS, RULER_ICON_PATHS, clampWidth, columnKeys, columnsOf, draggedWidth, tableIdFor, toggleFace, widthsFor,
  type ColumnWidths, type TableLayouts,
} from './tableLayoutModel';

const PHONE = '(max-width: 767px)';
const HANDLE = 10;
const BLUE = '#2563eb';

export type LayoutOptions = {
  root: HTMLElement;
  tabKey: string;
  layouts: TableLayouts;
  canManage: boolean;
  save: (id: string, columns: ColumnWidths) => Promise<void>;
  reset: (id: string) => Promise<void>;
};
export type LayoutController = { setLayouts: (layouts: TableLayouts) => void; dispose: () => void };

type Managed = { table: HTMLTableElement; id: string; keys: string[]; cells: HTMLTableCellElement[] };
type Edit = {
  managed: Managed; draft: number[]; busy: boolean;
  toolbar: HTMLDivElement; message: HTMLSpanElement; handles: HTMLDivElement[];
};

// ── Reading a table ────────────────────────────────────────────────────────────

function headerRow(table: HTMLTableElement): HTMLTableRowElement | null {
  const rows = Array.from(table.tHead?.rows || []);
  const last = rows[rows.length - 1] || (table.rows[0]?.querySelector('th') ? table.rows[0] : null);
  return last || null;
}

/** Every table a width can be fixed on: a plain header row, no spanning header, and not one nested in another or opted out with data-no-layout. */
function managedTables(root: HTMLElement, tabKey: string): Managed[] {
  const found: Managed[] = [];
  let index = 0;
  root.querySelectorAll<HTMLTableElement>('table').forEach(table => {
    if (table.parentElement?.closest('table') || table.closest('[data-no-layout]')) return;
    const position = index++;
    const row = headerRow(table);
    if (!row) return;
    const cells = Array.from(row.cells);
    if (cells.length < 2 || cells.length > MAX_COLUMNS || cells.some(cell => cell.colSpan > 1 || cell.rowSpan > 1)) return;
    const keys = columnKeys(cells.map(cell => (cell.textContent || '').replace(/\s+/g, ' ').trim()));
    found.push({ table, id: tableIdFor(table.getAttribute('data-table-id'), tabKey, position), keys, cells });
  });
  return found;
}

// ── Writing widths: only what differs, and every change remembered so it can be undone ───

const touched = new WeakMap<HTMLElement, Map<string, string>>();
const ours = new Set<HTMLTableElement>();

function put(element: HTMLElement, property: string, value: string) {
  const before = element.style.getPropertyValue(property);
  if (before === value) return;
  let memory = touched.get(element);
  if (!memory) touched.set(element, memory = new Map());
  if (!memory.has(property)) memory.set(property, before);
  if (value) element.style.setProperty(property, value); else element.style.removeProperty(property);
}

function unput(element: HTMLElement, property: string) {
  const memory = touched.get(element);
  if (!memory?.has(property)) return;
  const value = memory.get(property) as string;
  if (value) element.style.setProperty(property, value); else element.style.removeProperty(property);
  memory.delete(property);
}

function restore(element: HTMLElement) {
  const memory = touched.get(element);
  if (!memory) return;
  memory.forEach((value, property) => { if (value) element.style.setProperty(property, value); else element.style.removeProperty(property); });
  touched.delete(element);
}

function columnElements(table: HTMLTableElement, count: number): HTMLTableColElement[] | null {
  const own = table.querySelector<HTMLElement>(':scope > colgroup');
  if (own) {
    const cols = Array.from(own.children).filter((child): child is HTMLTableColElement => child.tagName === 'COL');
    return cols.length === count && cols.every(col => !(col.span > 1)) ? cols : null;
  }
  const group = document.createElement('colgroup');
  group.setAttribute('data-tl-colgroup', '');
  const cols = Array.from({ length: count }, () => group.appendChild(document.createElement('col')));
  table.insertBefore(group, table.firstChild);
  return cols;
}

function clear(table: HTMLTableElement) {
  if (!ours.delete(table)) return;
  restore(table);
  table.removeAttribute('data-tl-fixed');
  table.querySelectorAll(':scope > colgroup[data-tl-colgroup]').forEach(group => group.remove());
  table.querySelectorAll<HTMLElement>(':scope > colgroup > col, th, td').forEach(restore);
  restore(table.parentElement as HTMLElement);
}

/** Fix the table's columns to these widths (null: leave that column to the table); null overall puts the table back as it was. */
function apply(managed: Managed, widths: (number | null)[] | null) {
  const { table, cells } = managed;
  if (!widths) { clear(table); return; }
  ours.add(table);
  const known = widths.filter((width): width is number => width !== null);
  const total = known.reduce((sum, width) => sum + width, 0);
  table.setAttribute('data-tl-fixed', '');
  put(table, 'table-layout', 'fixed');
  put(table, 'min-width', `${total + (widths.length - known.length) * 40}px`);
  put(table, 'max-width', 'none');
  // Every column fixed: the table is as wide as they are, so a width shown is the width kept. Some left free: the table keeps its own width and shares the rest.
  if (known.length === widths.length) put(table, 'width', `${total}px`); else unput(table, 'width');
  const cols = columnElements(table, widths.length);
  widths.forEach((width, index) => {
    const value = width === null ? '' : `${width}px`;
    if (cols) put(cols[index], 'width', value);
    put(cells[index], 'width', value);
  });
  // A table wider than the card around it must scroll inside it, not be cut off by it (the dashboard clips what overflows).
  const parent = table.parentElement;
  if (parent && table.offsetWidth > parent.clientWidth + 1 && !/auto|scroll/.test(getComputedStyle(parent).overflowX)) put(parent, 'overflow-x', 'auto');
}

const naturalWidths = (cells: HTMLTableCellElement[]) => cells.map(cell => clampWidth(cell.getBoundingClientRect().width));

// ── The layer: the button, the toolbars, the handles ─────────────────────────────────

const cssText = (rules: Record<string, string>) => Object.entries(rules).map(([key, value]) => `${key}:${value}`).join(';');
const BUTTON = cssText({
  'font': '700 12px/1 inherit', 'padding': '6px 10px', 'border-radius': '8px', 'border': `1px solid ${BLUE}`,
  'background': '#fff', 'color': BLUE, 'cursor': 'pointer',
});

function button(label: string, onClick: () => void, primary = false) {
  const element = document.createElement('button');
  element.type = 'button';
  element.textContent = label;
  element.style.cssText = primary ? `${BUTTON};background:${BLUE};color:#fff` : BUTTON;
  element.addEventListener('click', onClick);
  return element;
}

/** The ruler of lucide, as an SVG element (the layer is not React's). */
function rulerIcon() {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  for (const [name, value] of Object.entries({ width: '16', height: '16', viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) svg.setAttribute(name, value);
  for (const d of RULER_ICON_PATHS) { const path = document.createElementNS(ns, 'path'); path.setAttribute('d', d); svg.appendChild(path); }
  return svg;
}

function paintToggle(element: HTMLButtonElement, editing: boolean) {
  const face = toggleFace(editing);
  element.title = face.title;
  element.setAttribute('aria-label', face.ariaLabel);
  element.style.background = face.active ? '#16a34a' : BLUE;
}

export function installTableLayouts(options: LayoutOptions): LayoutController {
  const { root, tabKey, canManage } = options;
  let layouts = options.layouts;
  let editing = false;
  let disposed = false;
  let timer = 0;
  let frame = 0;
  const edits = new Map<HTMLTableElement, Edit>();
  const phone = window.matchMedia(PHONE);

  let layer: HTMLDivElement | null = null;
  let toggle: HTMLButtonElement | null = null;
  if (canManage) {
    layer = document.createElement('div');
    layer.className = 'tl-overlay';
    layer.style.cssText = cssText({ 'position': 'fixed', 'inset': '0', 'pointer-events': 'none', 'z-index': '70', 'font-family': 'inherit' });
    toggle = button('', () => { editing = !editing; if (!editing) endEditing(); sync(); }, true);
    toggle.appendChild(rulerIcon());
    paintToggle(toggle, false);
    toggle.style.cssText += `;position:fixed;left:84px;bottom:24px;pointer-events:auto;box-shadow:0 2px 8px rgb(0 0 0 / .2);padding:5px;width:26px;height:26px;display:none;align-items:center;justify-content:center`;
    layer.appendChild(toggle);
    document.body.appendChild(layer);
  }

  function endEditing() {
    edits.forEach(edit => { edit.toolbar.remove(); edit.handles.forEach(handle => handle.remove()); });
    edits.clear();
  }

  function position(edit: Edit) {
    const { managed } = edit;
    const rect = managed.table.getBoundingClientRect();
    const visible = rect.bottom > 0 && rect.top < window.innerHeight && rect.width > 0;
    edit.toolbar.style.display = visible ? 'flex' : 'none';
    const top = Math.max(4, Math.min(rect.top - 34, window.innerHeight - 40));
    edit.toolbar.style.top = `${top}px`;
    edit.toolbar.style.right = `${Math.max(4, window.innerWidth - rect.right)}px`;
    managed.cells.forEach((cell, index) => {
      const handle = edit.handles[index];
      if (!handle) return;
      const box = cell.getBoundingClientRect();
      const rtl = getComputedStyle(managed.table).direction === 'rtl';
      const edge = rtl ? box.left : box.right;
      // A column scrolled out of the card around the table has its edge out of sight: no handle floats over the page for it.
      const frame = managed.table.parentElement?.getBoundingClientRect();
      const inside = !frame || (edge >= frame.left - 1 && edge <= frame.right + 1);
      handle.style.display = visible && inside ? 'block' : 'none';
      handle.style.top = `${box.top}px`;
      handle.style.height = `${box.height}px`;
      handle.style.left = `${edge - HANDLE / 2}px`;
    });
  }

  function say(edit: Edit, text: string) { edit.message.textContent = text; }

  async function run(edit: Edit, task: () => Promise<void>, done: string) {
    if (edit.busy) return;
    edit.busy = true;
    say(edit, '…');
    try { await task(); sync(); say(edit, done); } catch (error) { say(edit, error instanceof Error && error.message ? error.message : 'تعذر الحفظ'); }
    edit.busy = false;
  }

  /** The widths to start from: the approved ones, and for a column without one the width the table gives it by itself. */
  function freshDraft(managed: Managed): number[] {
    const saved = widthsFor(managed.keys, layouts[managed.id]);
    const complete = !!saved && saved.every(width => width !== null);
    apply(managed, complete ? saved : null);
    const natural = complete ? [] : naturalWidths(managed.cells);
    return managed.keys.map((_, index) => saved?.[index] ?? natural[index]);
  }

  function startEdit(managed: Managed) {
    const draft = freshDraft(managed);
    const toolbar = document.createElement('div');
    toolbar.style.cssText = cssText({
      'position': 'fixed', 'display': 'flex', 'gap': '6px', 'align-items': 'center', 'padding': '5px 8px', 'background': '#fff',
      'border': `1px solid ${BLUE}`, 'border-radius': '10px', 'box-shadow': '0 4px 14px rgb(0 0 0 / .18)', 'pointer-events': 'auto', 'direction': 'rtl',
    });
    const message = document.createElement('span');
    message.style.cssText = 'font:600 11px/1 inherit;color:#4b5563;min-width:48px';
    const edit: Edit = { managed, draft, busy: false, toolbar, message, handles: [] };
    toolbar.append(
      button('اعتماد', () => run(edit, async () => {
        const columns = columnsOf(edit.managed.keys, edit.draft);
        await options.save(edit.managed.id, columns);
        layouts = { ...layouts, [edit.managed.id]: columns };
      }, 'تم الاعتماد للجميع'), true),
      button('إعادة الضبط', () => run(edit, async () => {
        await options.reset(edit.managed.id);
        layouts = { ...layouts };
        delete layouts[edit.managed.id];
        edit.draft = freshDraft(edit.managed);
      }, 'رجع للمقاسات الأصلية')),
      button('إلغاء', () => { edit.draft = freshDraft(edit.managed); sync(); say(edit, ''); }),
      message,
    );
    layer?.appendChild(toolbar);
    managed.cells.forEach((_, index) => {
      const handle = document.createElement('div');
      handle.title = 'اسحب لتغيير عرض العمود';
      handle.style.cssText = cssText({
        'position': 'fixed', 'width': `${HANDLE}px`, 'cursor': 'col-resize', 'pointer-events': 'auto', 'touch-action': 'none',
        'background': 'rgb(37 99 235 / .28)', 'border-inline': `2px solid ${BLUE}`, 'box-sizing': 'border-box',
      });
      handle.addEventListener('pointerdown', event => {
        event.preventDefault();
        handle.setPointerCapture(event.pointerId);
        const startX = event.clientX;
        const startWidth = edit.draft[index];
        const rtl = getComputedStyle(edit.managed.table).direction === 'rtl';
        const move = (moved: PointerEvent) => {
          edit.draft[index] = draggedWidth(startWidth, startX, moved.clientX, rtl);
          apply(edit.managed, edit.draft);
          position(edit);
        };
        const stop = () => { handle.removeEventListener('pointermove', move); handle.removeEventListener('pointerup', stop); handle.removeEventListener('pointercancel', stop); };
        handle.addEventListener('pointermove', move);
        handle.addEventListener('pointerup', stop);
        handle.addEventListener('pointercancel', stop);
      });
      layer?.appendChild(handle);
      edit.handles.push(handle);
    });
    edits.set(managed.table, edit);
  }

  function sync() {
    timer = 0;
    if (disposed) return;
    const tables = phone.matches ? [] : managedTables(root, tabKey);
    if (phone.matches) { ours.forEach(clear); endEditing(); }
    if (toggle) {
      toggle.style.display = tables.length ? 'flex' : 'none';
      paintToggle(toggle, editing);
    }
    const present = new Set(tables.map(entry => entry.table));
    edits.forEach((edit, table) => {
      if (present.has(table) && edit.managed.keys.length === tables.find(entry => entry.table === table)!.keys.length) return;
      edit.toolbar.remove(); edit.handles.forEach(handle => handle.remove()); edits.delete(table);
    });
    for (const managed of tables) {
      if (!editing) { apply(managed, widthsFor(managed.keys, layouts[managed.id])); continue; }
      let edit = edits.get(managed.table);
      if (!edit) { startEdit(managed); edit = edits.get(managed.table); }
      if (!edit) continue;
      edit.managed = managed;
      apply(managed, edit.draft);
      position(edit);
    }
  }

  const schedule = () => { if (!timer && !disposed) timer = window.setTimeout(sync, 80); };
  const reposition = () => { if (!frame && editing) frame = window.requestAnimationFrame(() => { frame = 0; edits.forEach(position); }); };

  const observer = new MutationObserver(schedule);
  observer.observe(root, { childList: true, subtree: true });
  window.addEventListener('scroll', reposition, true);
  window.addEventListener('resize', schedule);
  phone.addEventListener('change', schedule);
  sync();

  return {
    setLayouts(next) { layouts = next; schedule(); },
    dispose() {
      disposed = true;
      observer.disconnect();
      window.removeEventListener('scroll', reposition, true);
      window.removeEventListener('resize', schedule);
      phone.removeEventListener('change', schedule);
      window.clearTimeout(timer);
      window.cancelAnimationFrame(frame);
      ours.forEach(clear);
      layer?.remove();
    },
  };
}
