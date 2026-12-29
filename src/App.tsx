import { useEffect } from 'react';
import { IBox, ICards, ISearch, IUser } from './components/icons';
import { Loading, ToastHost } from './components/ui';
import { loadNameIndex, useOnline } from './lib/hooks';
import { navigate, useRoute } from './lib/router';
import { startAuth, startDataLoad, useStore } from './lib/store';
import CardScreen from './screens/CardScreen';
import CollectionScreen from './screens/CollectionScreen';
import DecksScreen from './screens/DecksScreen';
import ListScreen from './screens/ListScreen';
import LifeScreen from './screens/LifeScreen';
import LoginScreen from './screens/LoginScreen';
import ProfileScreen from './screens/ProfileScreen';
import SearchScreen from './screens/SearchScreen';

const TABS = [
  { name: 'collection', label: 'Collection', Icon: IBox, match: ['collection'] },
  { name: 'decks', label: 'Decks', Icon: ICards, match: ['decks'] },
  { name: 'search', label: 'Search', Icon: ISearch, match: ['search', 'card'] },
  { name: 'profile', label: 'Profile', Icon: IUser, match: ['profile'] },
];

export default function App() {
  const route = useRoute();
  const authReady = useStore((s) => s.authReady);
  const lists = useStore((s) => s.lists);
  const online = useOnline();

  useEffect(() => {
    startAuth();
    startDataLoad();
    void loadNameIndex().catch(() => undefined);
  }, []);

  let screen;
  switch (route.name) {
    case 'card':
      screen = <CardScreen />;
      break;
    case 'collection':
      screen = <CollectionScreen />;
      break;
    case 'decks':
      screen = <DecksScreen />;
      break;
    case 'list':
      screen = <ListScreen key={route.params[0]} />;
      break;
    case 'profile':
      screen = <ProfileScreen />;
      break;
    case 'login':
      screen = <LoginScreen />;
      break;
    case 'life':
      screen = <LifeScreen />;
      break;
    default:
      screen = <SearchScreen key={route.raw.startsWith('search') ? 'search' : 'home'} />;
  }

  const listType = route.name === 'list' ? (route.params[0] === 'all' ? 'binder' : lists.find((l) => l.id === route.params[0])?.type) : null;
  const activeTab = route.name === 'list' ? (listType === 'deck' ? 'decks' : 'collection') : TABS.find((t) => t.match.includes(route.name))?.name ?? 'search';

  return (
    <div className="app">
      {!online ? <div className="offline-bar">Offline — changes will sync later</div> : null}
      {!authReady && !['search', 'card', 'life'].includes(route.name) ? <Loading /> : screen}
      {route.name !== 'login' && route.name !== 'life' ? (
        <nav className="tabbar" aria-label="Main">
          {TABS.map(({ name, label, Icon }) => (
            <a
              key={name}
              href={`#/${name}`}
              className={activeTab === name ? 'active' : ''}
              aria-current={activeTab === name ? 'page' : undefined}
              onClick={(e) => {
                e.preventDefault();
                navigate(name);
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
