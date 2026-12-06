'use strict';
// Drives a whole admin screen in a test with no browser and no DOM library: the screen's own source is bundled with esbuild from the admin's
// dependencies, its function components are run by a small renderer that gives them real state, effects and refs, and the test works on what they
// drew (host elements with their props) the way a person works on a page: finds a button by its text, clicks it, types into a field, waits for
// the answer. Whatever leaves the screen goes through a fake `fetch`, so a test sees the exact requests (path, query, body) the screen sends.
//
// Not a browser: nothing is laid out, no CSS runs, portals draw in place. What it is good for is state — which filters, which page, which dialog is
// open, which request is sent — across a re-render, a remount and a save.
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..');
const nm = path.join(ROOT, 'admin', 'node_modules');
const SUPPORT = __dirname;

const sym = name => Symbol.for(name);
const T = {
  fragment: sym('react.fragment'), memo: sym('react.memo'), forwardRef: sym('react.forward_ref'), context: sym('react.context'), provider: sym('react.provider'),
  consumer: sym('react.consumer'), suspense: sym('react.suspense'), portal: sym('react.portal'), strict: sym('react.strict_mode'), profiler: sym('react.profiler'),
};

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
const tick = () => new Promise(resolve => setImmediate(resolve));
const BUILT = new Map();

/** The screen's source, bundled; `stubs` puts the test's own file in place of a module (a path ending as written without its extension → a file under tests/support). */
async function bundle(relativeFile, { stubs = {} } = {}) {
  let esbuild; let React;
  try { esbuild = require(path.join(nm, 'esbuild')); React = require(path.join(nm, 'react')); } catch { return null; }
  const keys = Object.keys(stubs);
  const plugin = {
    name: 'stubs',
    setup(build) {
      build.onResolve({ filter: /.*/ }, async args => {
        if (args.pluginData?.inner || args.kind === 'entry-point' || !keys.length) return undefined;
        if (keys.includes(args.path)) return { path: path.join(SUPPORT, stubs[args.path]) };
        const resolved = await build.resolve(args.path, { resolveDir: args.resolveDir, kind: args.kind, importer: args.importer, pluginData: { inner: true } });
        if (!resolved.path) return resolved;
        const normal = resolved.path.replace(/\\/g, '/').replace(/\.(tsx?|jsx?)$/, '');
        const hit = keys.find(key => normal.endsWith(key));
        return hit ? { path: path.join(SUPPORT, stubs[hit]) } : resolved;
      });
    },
  };
  // Built once per file and stubs in a test process (a screen test mounts the same screen many times; each build took seconds), evaluated afresh on
  // every mount so no module state outlives a screen.
  const cacheKey = JSON.stringify([relativeFile, stubs]);
  if (!BUILT.has(cacheKey)) {
    BUILT.set(cacheKey, esbuild.build({
      entryPoints: [path.join(ROOT, relativeFile)], bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'automatic', logLevel: 'silent',
      nodePaths: [nm], define: { 'import.meta.env': '{}' }, external: ['react', 'react-dom', 'react/jsx-runtime', 'react/jsx-dev-runtime'], plugins: [plugin],
    }).then(out => out.outputFiles[0].text).catch(error => { BUILT.delete(cacheKey); throw error; }));
  }
  const code = await BUILT.get(cacheKey);
  const module = { exports: {} };
  new Function('module', 'exports', 'require', code)(module, module.exports, id => (id === 'react' ? React : require(path.join(nm, id))));
  return { module: module.exports, React };
}

class MemoryStore {
  constructor() { this.map = new Map(); }
  get length() { return this.map.size; }
  key(index) { return [...this.map.keys()][index] ?? null; }
  getItem(key) { return this.map.has(key) ? this.map.get(key) : null; }
  setItem(key, value) { this.map.set(String(key), String(value)); }
  removeItem(key) { this.map.delete(key); }
  clear() { this.map.clear(); }
}

/**
 * The browser the screen runs in: storage that outlives a screen (a remount reads what the last one wrote, as a reload does), a window with its events,
 * and a `fetch` answered by `answer({ method, path, query, body })` — the return value is the JSON body, a thrown Error is a refusal.
 */
function makeBrowser({ answer = () => ({}), mobile = false, pathname = '/dashboard/online_clients' } = {}) {
  const requests = [];
  const listeners = new Map();
  const session = new MemoryStore();
  const local = new MemoryStore();
  let inFlight = 0;
  const win = {
    location: { pathname, search: '', href: `http://lab${pathname}`, assign() { /* the session ended: nothing to draw */ } },
    addEventListener(name, fn) { if (!listeners.has(name)) listeners.set(name, new Set()); listeners.get(name).add(fn); },
    removeEventListener(name, fn) { listeners.get(name)?.delete(fn); },
    dispatchEvent(event) { for (const fn of [...(listeners.get(event.type) || [])]) fn(event); return true; },
    matchMedia: () => ({ matches: mobile, addEventListener() {}, removeEventListener() {} }),
    innerWidth: mobile ? 375 : 1366, innerHeight: 900, scrollTo() {}, getComputedStyle: () => ({}), open() { return null; },
    setTimeout, clearTimeout, setInterval, clearInterval, requestAnimationFrame: fn => setTimeout(fn, 0), cancelAnimationFrame: clearTimeout,
  };
  const downloads = []; const copied = [];
  const blobs = new Map();
  const makeElement = tag => ({ tag, style: {}, setAttribute() {}, select() {}, appendChild() {}, removeChild() {}, click() { if (this.download) downloads.push({ name: this.download, blob: blobs.get(this.href) }); } });
  const doc = {
    addEventListener: win.addEventListener, removeEventListener: win.removeEventListener, body: { appendChild() {}, removeChild() {} }, documentElement: { dir: 'rtl' }, title: '', cookie: '', visibilityState: 'visible', hidden: false,
    querySelector: () => null, querySelectorAll: () => [], getElementById: () => null, createElement: makeElement, execCommand: () => false,
  };
  const fetchFake = async (input, init = {}) => {
    const url = new URL(String(input), 'http://lab');
    const method = String(init.method || 'GET').toUpperCase();
    const query = Object.fromEntries(url.searchParams.entries());
    let body = init.body;
    if (typeof body === 'string') { try { body = JSON.parse(body); } catch { /* not JSON */ } }
    const request = { method, path: url.pathname.replace(/^\/api/, ''), query, body };
    requests.push(request);
    inFlight += 1;
    try {
      await tick();
      const result = await answer(request);
      const text = JSON.stringify(result ?? {});
      return { ok: true, status: 200, statusText: 'OK', headers: { get: () => 'application/json' }, json: async () => JSON.parse(text), text: async () => text, clone() { return this; } };
    } catch (error) {
      const text = JSON.stringify({ error: String(error.message || error) });
      return { ok: false, status: error.status || 500, statusText: 'Error', headers: { get: () => 'application/json' }, json: async () => JSON.parse(text), text: async () => text, clone() { return this; } };
    } finally { inFlight -= 1; }
  };
  const globals = { window: win, document: doc, localStorage: local, sessionStorage: session, fetch: fetchFake, navigator: { userAgent: 'screen-driver', language: 'ar-EG', clipboard: { writeText: async text => { copied.push(text); } } }, self: win, requestAnimationFrame: win.requestAnimationFrame, cancelAnimationFrame: clearTimeout };
  const saved = {};
  const realCreate = URL.createObjectURL; const realRevoke = URL.revokeObjectURL;
  return {
    requests, session, local, window: win, downloads, copied, get inFlight() { return inFlight; },
    install() {
      for (const [name, value] of Object.entries(globals)) { saved[name] = Object.getOwnPropertyDescriptor(globalThis, name); Object.defineProperty(globalThis, name, { value, configurable: true, writable: true }); }
      URL.createObjectURL = blob => { const id = `blob:lab/${blobs.size + 1}`; blobs.set(id, blob); return id; };
      URL.revokeObjectURL = () => {};
    },
    restore() {
      for (const name of Object.keys(globals)) { if (saved[name]) Object.defineProperty(globalThis, name, saved[name]); else delete globalThis[name]; }
      URL.createObjectURL = realCreate; URL.revokeObjectURL = realRevoke;
    },
    /** The text of the nth file the screen handed to the browser to save. */
    async downloadText(index = downloads.length - 1) { return downloads[index] ? downloads[index].blob.text() : null; },
    /** The requests sent since the last call to this, oldest first. */
    take() { return requests.splice(0, requests.length); },
  };
}

/** The renderer: runs function components with state, effects and refs; the result is a tree of host elements. */
function createRenderer(React, rootElement, { onChange = () => {} } = {}) {
  const internals = React.__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE;
  const fibers = new Map();
  let tree = null;
  let dirty = false;
  let idCounter = 0;
  let renderCount = 0;
  let pendingEffects = [];
  let seen = new Set();
  const refCalls = new Map();
  let current = null;

  const sameDeps = (a, b) => a && b && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));
  const markDirty = () => { dirty = true; onChange(); };

  const contextOf = type => (type && type.$$typeof === T.provider ? type._context : type);
  const readContext = (fiber, context) => {
    for (let node = fiber.ctx; node; node = node.parent) if (node.context === context) return node.value;
    return context._currentValue;
  };

  const dispatcher = {
    useState(initial) {
      const hook = hookAt(() => ({ state: typeof initial === 'function' ? initial() : initial }));
      if (!hook.set) {
        hook.set = next => {
          const value = typeof next === 'function' ? next(hook.state) : next;
          if (Object.is(value, hook.state)) return;
          hook.state = value; markDirty();
        };
      }
      return [hook.state, hook.set];
    },
    useReducer(reducer, initialArg, init) {
      const hook = hookAt(() => ({ state: init ? init(initialArg) : initialArg }));
      hook.reducer = reducer;
      if (!hook.dispatch) {
        hook.dispatch = action => { const value = hook.reducer(hook.state, action); if (!Object.is(value, hook.state)) { hook.state = value; markDirty(); } };
      }
      return [hook.state, hook.dispatch];
    },
    useRef(initial) { return hookAt(() => ({ ref: { current: initial } })).ref; },
    useMemo(factory, deps) {
      const hook = hookAt(() => ({}));
      if (!hook.ready || !sameDeps(hook.deps, deps)) { hook.value = factory(); hook.deps = deps; hook.ready = true; }
      return hook.value;
    },
    useCallback(fn, deps) {
      const hook = hookAt(() => ({}));
      if (!hook.ready || !sameDeps(hook.deps, deps)) { hook.value = fn; hook.deps = deps; hook.ready = true; }
      return hook.value;
    },
    useEffect(fn, deps) { effect(fn, deps); },
    useLayoutEffect(fn, deps) { effect(fn, deps); },
    useInsertionEffect(fn, deps) { effect(fn, deps); },
    useImperativeHandle() {},
    useDebugValue() {},
    useContext(context) { return readContext(current, context); },
    useId() { return hookAt(() => ({ id: `:r${(idCounter += 1)}:` })).id; },
    useSyncExternalStore(subscribe, getSnapshot) { return getSnapshot(); },
    useTransition() { return [false, fn => { fn(); }]; },
    useDeferredValue(value) { return value; },
    useEffectEvent(fn) { return fn; },
    useOptimistic(value) { return [value, () => {}]; },
    useActionState(action, initial) { return [initial, () => {}, false]; },
    use(usable) { if (usable && typeof usable.then === 'function') throw new Error('use(promise) is not supported by the screen driver'); return readContext(current, usable); },
    useMemoCache(size) { return new Array(size); },
    readContext(context) { return readContext(current, context); },
    useHostTransitionStatus() { return false; },
  };

  function hookAt(make) {
    const fiber = current;
    const index = fiber.cursor;
    fiber.cursor += 1;
    if (!fiber.hooks[index]) fiber.hooks[index] = make();
    return fiber.hooks[index];
  }
  function effect(fn, deps) {
    const hook = hookAt(() => ({ deps: undefined, cleanup: undefined, first: true }));
    if (hook.first || !deps || !sameDeps(hook.deps, deps)) {
      hook.first = false;
      hook.deps = deps;
      pendingEffects.push(hook.run = () => { if (hook.cleanup) { const old = hook.cleanup; hook.cleanup = undefined; old(); } const result = fn(); hook.cleanup = typeof result === 'function' ? result : undefined; });
    }
  }

  function unmount(path) {
    for (const [key, fiber] of [...fibers]) {
      if (key === path || key.startsWith(`${path}.`) || key.startsWith(`${path}/`)) {
        fiber.hooks.forEach(hook => { if (hook && hook.cleanup) { hook.cleanup(); hook.cleanup = undefined; } });
        fibers.delete(key);
      }
    }
  }

  function callComponent(type, props, ref, fiberPath, ctx) {
    let fiber = fibers.get(fiberPath);
    if (fiber && fiber.type !== type) { unmount(fiberPath); fiber = undefined; }
    if (!fiber) { fiber = { type, hooks: [], cursor: 0, ctx }; fibers.set(fiberPath, fiber); }
    seen.add(fiberPath);
    fiber.cursor = 0; fiber.ctx = ctx;
    const previous = current; const previousDispatcher = internals.H;
    current = fiber; internals.H = dispatcher;
    try {
      return ref !== undefined && type.$$typeof === T.forwardRef ? type.render(props, ref) : (type.$$typeof === T.forwardRef ? type.render(props, null) : type(props));
    } finally { current = previous; internals.H = previousDispatcher; }
  }

  function renderNode(node, pathKey, ctx) {
    if (node === null || node === undefined || typeof node === 'boolean') return null;
    if (typeof node === 'string' || typeof node === 'number') return String(node);
    if (Array.isArray(node)) return node.map((child, index) => renderNode(child, `${pathKey}.${child && child.key !== null && child.key !== undefined ? `k${child.key}` : index}`, ctx)).filter(child => child !== null);
    if (typeof node[Symbol.iterator] === 'function' && typeof node !== 'object') return null;
    if (node.$$typeof === T.portal) return renderNode(node.children, `${pathKey}/portal`, ctx);
    if (node.$$typeof === undefined) return null;
    const { type } = node;
    const props = node.props || {};
    if (typeof type === 'string') {
      const { children, ...rest } = props;
      const hostChildren = renderNode(children, `${pathKey}/${type}`, ctx);
      const host = { type, props: rest, children: Array.isArray(hostChildren) ? hostChildren.flat() : (hostChildren === null ? [] : [hostChildren]), key: node.key };
      attachRef(host, pathKey, props.ref);
      return host;
    }
    if (type === T.fragment || type === T.suspense || type === T.strict || type === T.profiler) return flat(renderNode(props.children, `${pathKey}/f`, ctx));
    if (type && type.$$typeof === T.context) return flat(renderNode(props.children, `${pathKey}/p`, { context: type, value: props.value, parent: ctx }));
    if (type && type.$$typeof === T.provider) return flat(renderNode(props.children, `${pathKey}/p`, { context: type._context, value: props.value, parent: ctx }));
    if (type && type.$$typeof === T.consumer) return flat(renderNode(props.children(readContext({ ctx }, type._context)), `${pathKey}/c`, ctx));
    if (type && type.$$typeof === T.memo) return renderNode({ ...node, type: type.type }, pathKey, ctx);
    if (typeof type === 'function' || (type && type.$$typeof === T.forwardRef)) {
      const out = callComponent(type, props, props.ref, pathKey, ctx);
      return flat(renderNode(out, `${pathKey}/`, ctx));
    }
    throw new Error(`the screen driver cannot draw an element of type ${String(type && (type.$$typeof || type))}`);
  }
  const flat = value => (Array.isArray(value) ? (value.length === 1 ? value[0] : { type: '#fragment', props: {}, children: value.flat(), key: null }) : value);

  function attachRef(host, pathKey, ref) {
    if (!ref) return;
    const fake = host.element || (host.element = { nodeType: 1, tagName: host.type.toUpperCase(), props: host.props, style: {}, focus() {}, blur() {}, scrollIntoView() {}, getBoundingClientRect: () => ({ top: 0, left: 0, width: 100, height: 20 }), contains: () => false, closest: () => null, querySelector: () => null, querySelectorAll: () => [], setAttribute() {}, getAttribute: () => null, classList: { add() {}, remove() {}, contains: () => false }, addEventListener() {}, removeEventListener() {} });
    const key = `${pathKey}`;
    if (typeof ref === 'function') {
      if (refCalls.get(key) !== ref) { refCalls.set(key, ref); pendingEffects.push(() => { ref(fake); }); }
    } else if (ref.current !== fake) pendingEffects.push(() => { ref.current = fake; });
  }

  function flushEffects() {
    let guard = 0;
    while (pendingEffects.length) {
      if ((guard += 1) > 200) throw new Error('effects keep scheduling effects');
      const run = pendingEffects; pendingEffects = [];
      for (const item of run) item();
    }
  }

  function render() {
    renderCount += 1;
    dirty = false;
    seen = new Set();
    const output = renderNode(rootElement, 'root', null);
    for (const key of [...fibers.keys()]) if (!seen.has(key)) unmount(key);
    tree = output;
    flushEffects();
  }

  /** Renders until nothing is waiting to be drawn. */
  function flush() {
    let guard = 0;
    do {
      if ((guard += 1) > 100) throw new Error('the screen keeps re-rendering (more than 100 passes)');
      render();
    } while (dirty);
  }
  function unmountAll() { unmount('root'); for (const key of [...fibers.keys()]) unmount(key); tree = null; }

  return { flush, unmountAll, get tree() { return tree; }, get dirty() { return dirty; }, get renders() { return renderCount; } };
}

const textOf = node => (node == null ? '' : typeof node === 'string' ? node : node.children.map(textOf).join(''));
const squash = value => value.replace(/\s+/g, ' ').trim();
const matchText = (candidate, wanted) => (wanted instanceof RegExp ? wanted.test(candidate) : candidate === wanted || squash(candidate) === wanted);

/**
 * Opens a screen. `entry`: the screen's file; `component`: the export that is the screen; `props`; `providers`: wrappers, outermost first, as
 * [ModuleExport, props]; `stubs`: modules to stand in for; `browser`: the options of makeBrowser.
 */
async function mountScreen({ file, exportName = 'default', props = {}, stubs = {}, browser, wrap }) {
  const built = await bundle(file, { stubs });
  if (!built) return null;
  const { React, module } = built;
  const env = browser && browser.install ? browser : makeBrowser(browser);
  env.install();
  const Screen = module[exportName];
  const element = wrap ? wrap(React, React.createElement(Screen, props), module) : React.createElement(Screen, props);
  const renderer = createRenderer(React, element);
  const api = {
    React, module, browser: env, renderer,
    get tree() { return renderer.tree; },
    /** Renders what is dirty, then waits for the screen's requests to be answered (and what they cause), `wait` ms more first for a debounce. */
    async settle({ wait = 0 } = {}) {
      renderer.flush();
      if (wait) await sleep(wait);
      for (let round = 0; round < 60; round += 1) {
        await tick(); await tick();
        renderer.flush();
        if (!env.inFlight && !renderer.dirty) { await tick(); if (!env.inFlight && !renderer.dirty) break; }
      }
      return api;
    },
    all(predicate, from = renderer.tree) {
      const found = [];
      const walk = node => { if (node && typeof node === 'object') { if (predicate(node)) found.push(node); node.children.forEach(walk); } };
      walk(from);
      return found;
    },
    /** Host elements of `tag` whose text is `text` (a string, whole, or a RegExp). */
    byText(tag, text) { return api.all(node => node.type === tag && matchText(textOf(node), text)); },
    button(text) { const hits = api.byText('button', text).filter(node => !node.props.disabled); if (!hits.length) throw new Error(`no enabled button «${text}» on the screen`); return hits[0]; },
    hasButton(text) { return api.byText('button', text).length > 0; },
    byProp(tag, name, value) { return api.all(node => node.type === tag && node.props[name] === value); },
    text(node = renderer.tree) { return squash(textOf(node)); },
    /** A person clicking: the handler runs, the screen draws what changed. */
    async click(node) { if (node.props.disabled) return api; node.props.onClick?.({ preventDefault() {}, stopPropagation() {}, currentTarget: node.element || {}, target: node.element || {}, clientX: 0 }); return api.settle(); },
    /** Typing into a field or choosing in a select. */
    async change(node, value) {
      const target = { value, checked: typeof value === 'boolean' ? value : undefined, type: node.props.type, name: node.props.name };
      node.props.onChange?.({ target, currentTarget: target, preventDefault() {}, stopPropagation() {} });
      return api.settle();
    },
    async unmount() { renderer.unmountAll(); env.restore(); },
    unmountKeepingStorage() { renderer.unmountAll(); },
  };
  renderer.flush();
  return api;
}

module.exports = { mountScreen, makeBrowser, createRenderer, bundle, textOf, squash, sleep, tick };
