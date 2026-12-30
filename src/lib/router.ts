/**
 * Hash router with one navigation stack per tab (like an iPhone tab bar).
 *
 * Every tab keeps the screens the user opened in it (e.g. Decks → a deck → a card), and App keeps all of them mounted,
 * hiding the ones that are not on top, so switching tabs or going back returns to a screen exactly as it was left.
 * Data changes made elsewhere (prices, settings, cards added from another tab or device) still re-render hidden
 * screens, so they are up to date when shown again.
 *
 * Each screen's scroll position and the UI state it keeps with usePaneState() are saved on the device, so an app
 * update reload or a relaunch from the home screen comes back to the same place.
 */
import { createContext, type SetStateAction, useCallback, useContext, useEffect, useState, useSyncExternalStore } from 'react';

import {
  fixListRoutes,
  fromPath,
  type ListTab,
  livePaneKeys,
  type NavState,
  navKey,
  nextNav,
  parseRoute,
  pathOf,
  type Route,
  type TabName,
  tabRootState,
  validNav,
  visiblePaneKey,
} from './nav';

export { paneKey, parseRoute, pathOf, TAB_NAMES, tabRootState, visiblePaneKey } from './nav';
export type { NavState, Route, TabName } from './nav';

/** Lists live in the Decks or Collection tab depending on their type; App registers the lookup. */
let listTab: ListTab = () => null;
export function setListTabResolver(fn: ListTab) {
  listTab = fn;
}

// ---------------- persisted state (scroll + UI state per screen) ----------------

const STORAGE_KEY = 'mtgvault:nav';
interface Saved {
  v: 1;
  nav: NavState;
  scrolls: Record<string, number>;
  ui: Record<string, unknown>;
}
function loadSaved(): Saved | null {
  try {
    const s = JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null') as Saved | null;
    return s && s.v === 1 && validNav(s.nav) ? s : null;
  } catch {
    return null;
  }
}

const hashPath = () => window.location.hash.replace(/^#\/?/, '');

const saved = loadSaved();
let scrolls: Record<string, number> = saved?.scrolls ?? {};
const ui: Record<string, unknown> = saved?.ui ?? {};

function initialNav(): NavState {
  const h = hashPath();
  // same screen as when the app was last open (update reload), or opened from the home screen (no hash)
  if (saved && (!h || h === pathOf(saved.nav))) return saved.nav;
  return fromPath(h, undefined, listTab);
}

let nav: NavState = initialNav();
prune(nav);

let persistTimer: ReturnType<typeof setTimeout> | undefined;
function persistNow() {
  clearTimeout(persistTimer);
  persistTimer = undefined;
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ v: 1, nav, scrolls, ui } satisfies Saved));
  } catch {
    // storage full / private mode: state is kept for this session only
  }
}
function persistSoon() {
  if (!persistTimer) persistTimer = setTimeout(persistNow, 400);
}

/** forget scroll/UI state of screens that were closed (popped), so a new screen in their place starts fresh */
function prune(n: NavState) {
  const live = livePaneKeys(n);
  const isLive = (k: string) => live.has(k.split('|')[0]);
  scrolls = Object.fromEntries(Object.entries(scrolls).filter(([k]) => live.has(k)));
  for (const k of Object.keys(ui)) if (!isLive(k)) delete ui[k];
}

function saveScroll() {
  scrolls[visiblePaneKey(nav)] = window.scrollY;
}

// ---------------- store ----------------

const listeners = new Set<() => void>();
const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};
export function useNav(): NavState {
  return useSyncExternalStore(subscribe, () => nav);
}
/** tabRootState of one tab, live; re-renders only when that changes (not on every navigation elsewhere) */
export function useTabRootState(tab: TabName): ReturnType<typeof tabRootState> {
  return useSyncExternalStore(subscribe, () => tabRootState(nav, tab));
}
export const getNav = () => nav;

/**
 * Called with the next state in the tap that navigates, before anything changes: for what a browser only allows
 * directly in a tap (resuming the Scan tab's camera). Not called for the phone's own back swipe, which is no tap.
 */
let beforeShow: ((next: NavState) => void) | null = null;
export function setBeforeShow(fn: (next: NavState) => void): () => void {
  beforeShow = fn;
  return () => {
    if (beforeShow === fn) beforeShow = null;
  };
}

function commit(next: NavState, mode: 'push' | 'replace') {
  if (navKey(next) === navKey(nav) && pathOf(next) === hashPath()) return;
  beforeShow?.(next);
  saveScroll();
  const prevKey = navKey(nav);
  nav = next;
  prune(next);
  const url = `#/${pathOf(next)}`;
  const st = (window.history.state ?? {}) as { app?: number; prev?: string | null };
  if (mode === 'push') window.history.pushState({ app: (st.app ?? 0) + 1, nav: next, prev: prevKey }, '', url);
  else window.history.replaceState({ ...st, nav: next }, '', url);
  persistSoon();
  listeners.forEach((l) => l());
}

if (typeof window !== 'undefined') {
  window.history.scrollRestoration = 'manual';
  // tie the current history entry to the restored state, so Back/Forward know it
  const st = (window.history.state ?? {}) as { app?: number };
  window.history.replaceState({ ...st, app: st.app ?? 0, nav }, '', `#/${pathOf(nav)}`);
  window.addEventListener('popstate', (e) => {
    saveScroll();
    const s = e.state as { nav?: unknown } | null;
    nav = validNav(s?.nav) ? s.nav : fromPath(hashPath(), nav, listTab);
    prune(nav);
    persistSoon();
    listeners.forEach((l) => l());
  });
  const flush = () => {
    saveScroll();
    persistNow();
  };
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && flush());
}

// ---------------- navigation API ----------------

/** Open a route. Card pages open in the current tab; decks/lists in their own tab. */
export function navigate(path: string, opts: { replace?: boolean } = {}) {
  commit(nextNav(nav, path, !!opts.replace, listTab), opts.replace ? 'replace' : 'push');
}

/** Tab bar: show the tab as it was left; tapping the current tab again goes back to its first screen. */
export function selectTab(tab: TabName) {
  if (nav.active === tab && !nav.overlay) {
    const stack = nav.stacks[tab] ?? [tab];
    if (stack.length > 1) commit({ ...nav, stacks: { ...nav.stacks, [tab]: [stack[0]] } }, 'push');
    else window.scrollTo({ top: 0, behavior: 'smooth' });
    return;
  }
  commit({ active: tab, stacks: { ...nav.stacks, [tab]: nav.stacks[tab] ?? [tab] }, overlay: null }, 'push');
}

/** Back within the current tab (or close a full-screen page). */
export function back(fallback = 'search') {
  let target: NavState;
  if (nav.overlay) target = { ...nav, overlay: null };
  else {
    const stack = nav.stacks[nav.active] ?? [];
    if (stack.length <= 1) return navigate(fallback, { replace: true });
    target = { ...nav, stacks: { ...nav.stacks, [nav.active]: stack.slice(0, -1) } };
  }
  // when the previous history entry is exactly that state, really go back (keeps browser history tidy)
  if ((window.history.state as { prev?: string } | null)?.prev === navKey(target)) {
    beforeShow?.(target); // the screen changes later, outside the tap
    window.history.back();
  } else commit(target, 'replace');
}

/** Close decks/lists deleted elsewhere and move misplaced ones (see fixListRoutes). Returns the closed list ids. */
export function syncListRoutes(types: Map<string, 'binder' | 'list' | 'deck'>): string[] {
  const { nav: next, closed } = fixListRoutes(nav, types);
  if (next) commit(next, 'replace');
  return closed;
}

/**
 * Restore the visible screen's scroll position. After a reload the content may still be loading, so keep trying for up
 * to 3 s — but stop as soon as the user scrolls or touches the screen.
 */
let cancelRestore: (() => void) | null = null;
export function restoreScroll() {
  cancelRestore?.();
  const y = scrolls[visiblePaneKey(nav)] ?? 0;
  const until = performance.now() + 3000;
  let frame = 0;
  const stop = () => {
    cancelAnimationFrame(frame);
    window.removeEventListener('wheel', stop);
    window.removeEventListener('touchstart', stop);
    cancelRestore = null;
  };
  const go = () => {
    window.scrollTo(0, y);
    if (Math.abs(window.scrollY - y) > 2 && performance.now() < until) frame = requestAnimationFrame(go);
    else stop();
  };
  window.addEventListener('wheel', stop, { passive: true });
  window.addEventListener('touchstart', stop, { passive: true });
  cancelRestore = stop;
  go();
}

// ---------------- per-screen context ----------------

export const RouteContext = createContext<Route | null>(null);
export const PaneContext = createContext<{ id: string; visible: boolean }>({ id: 'root', visible: true });

/** The route of the screen this component belongs to (each tab's screens keep their own route). */
export function useRoute(): Route {
  const r = useContext(RouteContext);
  const n = useNav();
  return r ?? parseRoute(pathOf(n));
}

/** false while this screen is hidden (another tab or a screen on top of it is showing). */
export function usePaneVisible(): boolean {
  return useContext(PaneContext).visible;
}

/**
 * useState that is kept per screen and saved on the device, so the screen comes back the same after switching tabs,
 * going back, an app update reload or a relaunch. Values must be JSON-serialisable.
 */
export function usePaneState<T>(name: string, initial: T | (() => T)): [T, (v: SetStateAction<T>) => void] {
  const { id } = useContext(PaneContext);
  const key = `${id}|${name}`;
  const [v, setV] = useState<T>(() => (key in ui ? (ui[key] as T) : typeof initial === 'function' ? (initial as () => T)() : initial));
  useEffect(() => {
    ui[key] = v;
    persistSoon();
  }, [key, v]);
  const set = useCallback((nv: SetStateAction<T>) => setV(nv), []);
  return [v, set];
}
