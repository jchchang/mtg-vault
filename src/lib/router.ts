import { useEffect, useState } from 'react';

export interface Route {
  name: string;
  params: string[];
  query: URLSearchParams;
  raw: string;
}

function parse(): Route {
  const raw = window.location.hash.replace(/^#\/?/, '');
  const [path, qs] = raw.split('?');
  const parts = path.split('/').filter(Boolean).map(decodeURIComponent);
  return { name: parts[0] || 'search', params: parts.slice(1), query: new URLSearchParams(qs || ''), raw };
}

export function useRoute(): Route {
  const [route, setRoute] = useState(parse);
  useEffect(() => {
    const on = () => setRoute(parse());
    window.addEventListener('hashchange', on);
    window.addEventListener('popstate', on);
    return () => {
      window.removeEventListener('hashchange', on);
      window.removeEventListener('popstate', on);
    };
  }, []);
  return route;
}

/** In-app navigation. History entries we push carry state.app so back() knows it can pop. */
export function navigate(path: string, opts: { replace?: boolean } = {}) {
  const target = `#/${path.replace(/^#?\/?/, '')}`;
  if (target === window.location.hash) return;
  if (opts.replace) window.history.replaceState(window.history.state, '', target);
  else window.history.pushState({ app: ((window.history.state as { app?: number } | null)?.app ?? 0) + 1 }, '', target);
  window.dispatchEvent(new HashChangeEvent('hashchange'));
  window.scrollTo(0, 0);
}

export function back(fallback = 'search') {
  if ((window.history.state as { app?: number } | null)?.app) window.history.back();
  else navigate(fallback, { replace: true });
}
