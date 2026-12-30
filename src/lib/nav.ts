/**
 * Navigation rules (pure): one stack of screens per tab, plus full-screen overlays. router.ts holds the live state.
 */

export interface Route {
  name: string;
  params: string[];
  query: URLSearchParams;
  raw: string;
}

const safeDecode = (s: string) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

export function parseRoute(raw: string): Route {
  const clean = raw.replace(/^#?\/?/, '');
  const [path, qs] = clean.split('?');
  const parts = path.split('/').filter(Boolean).map(safeDecode);
  return { name: parts[0] || 'search', params: parts.slice(1), query: new URLSearchParams(qs || ''), raw: clean };
}

export type TabName = 'collection' | 'decks' | 'scan' | 'search' | 'profile';
export const TAB_NAMES: TabName[] = ['collection', 'decks', 'scan', 'search', 'profile'];
export const isTab = (name: string): name is TabName => (TAB_NAMES as string[]).includes(name);
/** full-screen routes shown over the tabs (no tab bar) */
export const OVERLAYS = new Set(['login', 'life']);

export interface NavState {
  active: TabName;
  /** routes opened in each tab, first screen first */
  stacks: Partial<Record<TabName, string[]>>;
  overlay: string | null;
}

// ---------------- route helpers ----------------

/** Which tab a deck/list id belongs to (Decks or Collection), or null when the lists are not loaded yet. */
export type ListTab = (id: string) => TabName | null;
const noLists: ListTab = () => null;

function tabOf(path: string, current: TabName, listTab: ListTab): TabName {
  const r = parseRoute(path);
  if (isTab(r.name)) return r.name;
  if (r.name === 'list') {
    if (r.params[0] === 'all') return 'collection';
    // a deck/binder created a moment ago may not be in the lists yet: keep it in the tab it was opened from
    return listTab(r.params[0]) ?? (current === 'decks' || current === 'collection' ? current : 'collection');
  }
  return current; // card pages open inside the tab they were opened from
}

const isRootPath = (path: string) => isTab(parseRoute(path).name);

/** What makes two routes "the same screen": a card page stays one screen while switching printings. */
function identity(path: string): string {
  const r = parseRoute(path);
  if (r.name === 'list') return `list/${r.params[0] ?? ''}`;
  return r.name;
}

export const paneKey = (tab: TabName, index: number, path: string) => `${tab}:${index}:${identity(path)}`;
export const overlayKey = (path: string) => `overlay:${identity(path)}`;

export function pathOf(n: NavState): string {
  if (n.overlay) return n.overlay;
  const stack = n.stacks[n.active];
  return stack?.[stack.length - 1] ?? n.active;
}

/**
 * Where a tab's first screen stands: 'showing'; 'covered' by a screen opened inside that tab (e.g. a card page opened
 * from the Scan tab), with the tab still in front; or 'away' (another tab, or a full-screen page over the tabs).
 */
export function tabRootState(n: NavState, tab: TabName): 'showing' | 'covered' | 'away' {
  if (n.overlay || n.active !== tab) return 'away';
  return (n.stacks[tab]?.length ?? 1) > 1 ? 'covered' : 'showing';
}

export function visiblePaneKey(n: NavState): string {
  if (n.overlay) return overlayKey(n.overlay);
  const stack = n.stacks[n.active] ?? [n.active];
  return paneKey(n.active, stack.length - 1, stack[stack.length - 1]);
}

export function livePaneKeys(n: NavState): Set<string> {
  const keys = new Set<string>();
  for (const t of TAB_NAMES) (n.stacks[t] ?? []).forEach((p, i) => keys.add(paneKey(t, i, p)));
  if (n.overlay) keys.add(overlayKey(n.overlay));
  return keys;
}

export const navKey = (n: NavState) => JSON.stringify([n.active, n.overlay, TAB_NAMES.map((t) => n.stacks[t] ?? null)]);

export function validNav(v: unknown): v is NavState {
  const n = v as NavState;
  return (
    !!n &&
    typeof n === 'object' &&
    isTab(n.active) &&
    typeof n.stacks === 'object' &&
    n.stacks !== null &&
    Object.entries(n.stacks).every(([t, s]) => isTab(t) && Array.isArray(s) && s.length > 0 && s.every((p) => typeof p === 'string')) &&
    (n.overlay === null || typeof n.overlay === 'string')
  );
}

/** The state after opening `path` from `cur`. */
export function nextNav(cur: NavState, path: string, replace: boolean, listTab: ListTab = noLists): NavState {
  const p = path.replace(/^#?\/?/, '') || 'search';
  if (OVERLAYS.has(parseRoute(p).name)) return { ...cur, overlay: p };
  const tab = tabOf(p, cur.active, listTab);
  const stacks = { ...cur.stacks };
  const stack = stacks[tab] ?? [];
  if (isRootPath(p)) {
    // a tab's first screen (e.g. after deleting a deck, or a search URL): back to the start of that tab
    stacks[tab] = [p];
  } else if (tab === cur.active) {
    if (replace && stack.length > 1) stacks[tab] = [...stack.slice(0, -1), p];
    else if (stack[stack.length - 1] !== p) stacks[tab] = [...(stack.length ? stack : [tab]), p];
  } else if (stack[stack.length - 1] !== p) {
    // a deck/list opened from another tab: show it in its own tab, on top of that tab's first screen
    stacks[tab] = [tab, p];
  }
  return { active: tab, stacks, overlay: null };
}

/** State for a URL opened directly (a link, or a Back/Forward entry without saved state). */
export function fromPath(path: string, base?: NavState, listTab: ListTab = noLists): NavState {
  const empty: NavState = { active: 'search', stacks: {}, overlay: null };
  const n = nextNav(base ?? empty, path, false, listTab);
  // a link straight to a deck or card still has its tab's first screen underneath (so Back works)
  if (!n.overlay && !n.stacks[n.active]) n.stacks[n.active] = [n.active];
  if (n.overlay) {
    const under: TabName = parseRoute(path).name === 'life' ? 'decks' : 'profile';
    if (!base) return { active: under, stacks: { [under]: [under] }, overlay: n.overlay };
  }
  return n;
}

/**
 * Keep tabs consistent with the user's lists: a deck/list deleted elsewhere is closed (its tab goes back to the screen
 * underneath), and a list opened from a link before lists loaded moves to its real tab.
 * Returns the new state (null when nothing changes) and the ids of closed lists.
 */
export function fixListRoutes(nav: NavState, types: Map<string, 'binder' | 'list' | 'deck'>): { nav: NavState | null; closed: string[] } {
  const closed: string[] = [];
  const stacks = { ...nav.stacks };
  let active = nav.active;
  let changed = false;
  const listId = (p: string) => {
    const r = parseRoute(p);
    return r.name === 'list' && r.params[0] && r.params[0] !== 'all' ? r.params[0] : null;
  };
  const listTabs: TabName[] = ['collection', 'decks'];
  // 1. deleted decks/lists: close them (and anything opened on top of them)
  for (const t of listTabs) {
    const stack = stacks[t];
    const i = stack ? stack.findIndex((p) => { const id = listId(p); return !!id && !types.has(id); }) : -1;
    if (!stack || i < 0) continue;
    for (const p of stack.slice(i)) {
      const id = listId(p);
      if (id && !types.has(id) && !closed.includes(id)) closed.push(id);
    }
    stacks[t] = stack.slice(0, Math.max(1, i));
    changed = true;
  }
  // 2. a list opened from a link before the lists loaded, in the wrong tab: move it to its own tab
  for (const t of listTabs) {
    const stack = stacks[t];
    const i = stack ? stack.findIndex((p) => { const id = listId(p); return !!id && (types.get(id) === 'deck') !== (t === 'decks'); }) : -1;
    if (!stack || i < 0) continue;
    const right: TabName = t === 'decks' ? 'collection' : 'decks';
    stacks[right] = [right, stack[i]];
    stacks[t] = stack.slice(0, Math.max(1, i));
    if (active === t) active = right;
    changed = true;
  }
  return { nav: changed ? { ...nav, active, stacks } : null, closed };
}
