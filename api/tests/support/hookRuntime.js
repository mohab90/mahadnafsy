'use strict';
/**
 * A tiny runtime for the admin's React hooks (no DOM, no test renderer): a hook's module is bundled with esbuild from the admin's own dependencies,
 * the hooks of React are replaced by a synchronous implementation that keeps the slots, runs the effects after each render and re-renders on a set-state
 * until nothing changes, and the modules a test wants to stand in for (the site data, the router, the toasts) are handed in by their import path.
 * Everything else — the rules, the routing, the load plan — runs as it is in the browser.
 */
const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..', '..');
const nm = path.join(ROOT, 'admin', 'node_modules');

function fakeReact(real) {
  let cur = null;
  const same = (a, b) => a && b && a.length === b.length && a.every((x, i) => Object.is(x, b[i]));
  const slot = () => { const s = cur.slots[cur.i] ?? (cur.slots[cur.i] = {}); cur.i += 1; return s; };
  const api = {
    ...real,
    useState(init) {
      const s = slot(); const comp = cur;
      if (!('v' in s)) {
        s.v = typeof init === 'function' ? init() : init;
        s.set = next => { const n = typeof next === 'function' ? next(s.v) : next; if (!Object.is(n, s.v)) { s.v = n; comp.dirty = true; } };
      }
      return [s.v, s.set];
    },
    useRef(init) { const s = slot(); if (!('r' in s)) s.r = { current: init }; return s.r; },
    useMemo(fn, deps) { const s = slot(); if (!('v' in s) || !same(s.d, deps)) { s.v = fn(); s.d = deps; } return s.v; },
    useCallback(fn, deps) { return api.useMemo(() => fn, deps); },
    useEffect(fn, deps) { const s = slot(); if (!deps || !s.d || !same(s.d, deps)) { s.d = deps; s.fn = fn; cur.pending.push(s); } },
    useContext(ctx) { return ctx._currentValue; },
    useId() { return 'id'; },
    lazy(loader) { const Lazy = () => null; Lazy.__lazy = loader; return Lazy; },
    useSyncExternalStore(subscribe, get) { return get(); },
    useReducer(reducer, init, initFn) { const [state, set] = api.useState(() => (initFn ? initFn(init) : init)); return [state, action => set(prev => reducer(prev, action))]; },
  };
  api.useLayoutEffect = api.useEffect; api.useInsertionEffect = api.useEffect;
  api.__setCurrent = c => { cur = c; };
  api.default = api;
  return api;
}

/** Bundles `entry` (relative to the repository) with `mocks`: { 'import path suffix': exportsObject }. Returns a promise of { module, host(hook, props), React }, or of null where the admin's dependencies are not installed. */
async function loadHooks(entry, mocks = {}) {
  let esbuild; let realReact;
  try { esbuild = require(path.join(nm, 'esbuild')); realReact = require(path.join(nm, 'react')); } catch { return null; }
  const keys = Object.keys(mocks);
  const plugin = {
    name: 'mocks',
    setup(build) {
      build.onResolve({ filter: /.*/ }, args => {
        const hit = keys.find(k => args.path === k || args.path.endsWith('/' + k));
        return hit ? { path: hit, namespace: 'mock' } : null;
      });
      build.onLoad({ filter: /.*/, namespace: 'mock' }, args => ({ contents: `module.exports = globalThis.__mocks[${JSON.stringify(args.path)}];`, loader: 'js' }));
    },
  };
  const out = await esbuild.build({
    entryPoints: [path.join(ROOT, entry)], bundle: true, write: false, format: 'cjs', platform: 'node', jsx: 'transform', keepNames: true, logLevel: 'silent',
    nodePaths: [nm], define: { 'import.meta.env': '{}' }, external: ['react', 'react-dom', 'react/jsx-runtime'], plugins: [plugin],
  });
  const React = fakeReact(realReact);
  globalThis.__mocks = mocks;
  const module = { exports: {} };
  new Function('module', 'exports', 'require', out.outputFiles[0].text)(module, module.exports, id => (id === 'react' ? React : require(path.join(nm, id))));
  /** Renders `hook(props)` like a component: effects run after every render, state changes re-render. `getProps` is a value or a function of the render number. */
  function host(hook, getProps = () => undefined) {
    const comp = { slots: [], i: 0, dirty: false, pending: [] };
    const state = { result: undefined, renders: 0, comp };
    const renderOnce = () => {
      comp.i = 0; comp.dirty = false; comp.pending = []; React.__setCurrent(comp);
      try { state.result = hook(typeof getProps === 'function' ? getProps(state.renders) : getProps); } finally { React.__setCurrent(null); }
      state.renders += 1;
      for (const s of comp.pending) { if (s.cleanup) s.cleanup(); const c = s.fn(); s.cleanup = typeof c === 'function' ? c : null; }
    };
    state.render = () => { renderOnce(); let n = 0; while (comp.dirty && n++ < 50) renderOnce(); return state.result; };
    state.unmount = () => { for (const s of comp.slots) if (s.cleanup) { s.cleanup(); s.cleanup = null; } };
    return state;
  }
  return { module: module.exports, host, React };
}

module.exports = { loadHooks };
