import { type ComponentType, useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import { IBox, ICards, IScan, ISearch, IUser } from './components/icons';
import { Loading, toast, ToastHost } from './components/ui';
import { loadNameIndex, useOnline } from './lib/hooks';
import {
  PaneContext,
  paneKey,
  parseRoute,
  restoreScroll,
  type Route,
  RouteContext,
  selectTab,
  setListTabResolver,
  syncListRoutes,
  TAB_NAMES,
  type TabName,
  useNav,
  visiblePaneKey,
} from './lib/router';
import { startAuth, startDataLoad, store, useStore } from './lib/store';
import CardScreen from './screens/CardScreen';
import CollectionScreen from './screens/CollectionScreen';
import DecksScreen from './screens/DecksScreen';
import LifeScreen from './screens/LifeScreen';
import ListScreen from './screens/ListScreen';
import LoginScreen from './screens/LoginScreen';
import ProfileScreen from './screens/ProfileScreen';
import ScanScreen from './screens/ScanScreen';
import SearchScreen from './screens/SearchScreen';

const TABS: { name: TabName; label: string; Icon: ComponentType }[] = [
  { name: 'collection', label: 'Collection', Icon: IBox },
  { name: 'decks', label: 'Decks', Icon: ICards },
  { name: 'scan', label: 'Scan', Icon: IScan },
  { name: 'search', label: 'Search', Icon: ISearch },
  { name: 'profile', label: 'Profile', Icon: IUser },
];

function Screen({ route }: { route: Route }) {
  const authReady = useStore((s) => s.authReady);
  if (!authReady && !['search', 'card', 'life', 'scan'].includes(route.name)) return <Loading />;
  switch (route.name) {
    case 'card':
      return <CardScreen />;
    case 'collection':
      return <CollectionScreen />;
    case 'decks':
      return <DecksScreen />;
    case 'list':
      return <ListScreen />;
    case 'profile':
      return <ProfileScreen />;
    case 'scan':
      return <ScanScreen />;
    case 'login':
      return <LoginScreen />;
    case 'life':
      return <LifeScreen />;
    default:
      return <SearchScreen />;
  }
}

/** One screen of a tab's stack. Hidden screens stay mounted, so they keep their state (and still get data updates). */
function Pane({ id, path, visible }: { id: string; path: string; visible: boolean }) {
  const route = useMemo(() => parseRoute(path), [path]);
  const ctx = useMemo(() => ({ id, visible }), [id, visible]);
  return (
    <div className="pane" hidden={!visible} data-pane={id}>
      <RouteContext.Provider value={route}>
        <PaneContext.Provider value={ctx}>
          <Screen route={route} />
        </PaneContext.Provider>
      </RouteContext.Provider>
    </div>
  );
}

export default function App() {
  const nav = useNav();
  const lists = useStore((s) => s.lists);
  const listsReady = useStore((s) => s.listsReady);
  const online = useOnline();
  const names = useRef(new Map<string, string>());

  useEffect(() => {
    startAuth();
    startDataLoad();
    void loadNameIndex().catch(() => undefined);
  }, []);

  // decks open in the Decks tab, binders and lists in Collection (read live: a list created a moment ago counts)
  useEffect(() => {
    setListTabResolver((id) => {
      const l = store.get().lists.find((x) => x.id === id);
      return l ? (l.type === 'deck' ? 'decks' : 'collection') : null;
    });
  }, []);
  useEffect(() => {
    for (const l of lists) names.current.set(l.id, l.name);
    if (!listsReady) return;
    // a deck or list deleted in another tab or on another device: its tab goes back to the list of decks/lists
    const closed = syncListRoutes(new Map(lists.map((l) => [l.id, l.type])));
    for (const id of closed) toast(`“${names.current.get(id) ?? 'That list'}” was deleted`);
  }, [lists, listsReady]);

  const visibleKey = visiblePaneKey(nav);
  useLayoutEffect(() => restoreScroll(), [visibleKey]);

  return (
    <div className="app">
      {!online ? <div className="offline-bar">Offline — changes will sync later</div> : null}
      {TAB_NAMES.flatMap((tab) =>
        (nav.stacks[tab] ?? []).map((path, i, stack) => {
          const id = paneKey(tab, i, path);
          return <Pane key={id} id={id} path={path} visible={!nav.overlay && nav.active === tab && i === stack.length - 1} />;
        }),
      )}
      {nav.overlay ? <Pane key={visibleKey} id={visibleKey} path={nav.overlay} visible /> : null}
      {!nav.overlay ? (
        <nav className="tabbar" aria-label="Main">
          {TABS.map(({ name, label, Icon }) => (
            <a
              key={name}
              href={`#/${name}`}
              className={nav.active === name ? 'active' : ''}
              aria-current={nav.active === name ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault();
                selectTab(name);
              }}
            >
              <Icon />
              {label}
            </a>
          ))}
        </nav>
      ) : null}
      <ToastHost />
    </div>
  );
}
