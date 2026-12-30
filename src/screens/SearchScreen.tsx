import { type FormEvent, useEffect, useRef, useState } from 'react';
import { IChevron, ISearch, IX } from '../components/icons';
import { NameThumb } from '../components/NameThumb';
import { OwnedBadge, useOwned } from '../components/Owned';
import { Empty, Loading } from '../components/ui';
import { searchNames } from '../lib/fuzzy';
import { useDebounced, useLocalStorage, useNameIndex, usePricing } from '../lib/hooks';
import { infoForName } from '../lib/owned';
import { navigate, usePaneState, useRoute } from '../lib/router';
import { autocomplete, cardImage, finishesOf, searchCards, snapFromCard } from '../lib/scryfall';
import { ensureThumbs } from '../lib/store';
import type { ScryfallCard } from '../lib/types';

type Mode = 'name' | 'text' | 'type' | 'advanced';
const MODES: { value: Mode; label: string; placeholder: string }[] = [
  { value: 'name', label: 'Name', placeholder: 'Card name…' },
  { value: 'text', label: 'Rules text', placeholder: 'e.g. draw a card' },
  { value: 'type', label: 'Type', placeholder: 'e.g. legendary dragon' },
  { value: 'advanced', label: 'Scryfall syntax', placeholder: 'e.g. id<=bg t:creature mv<=3' },
];

export interface RecentCard {
  id: string;
  name: string;
  img: string | null;
}

export function Highlight({ text, query }: { text: string; query: string }) {
  const q = query.trim().toLowerCase();
  const i = q ? text.toLowerCase().indexOf(q) : -1;
  if (i < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, i)}
      <mark>{text.slice(i, i + q.length)}</mark>
      {text.slice(i + q.length)}
    </>
  );
}

function buildQuery(mode: Mode, q: string): string {
  const t = q.trim();
  if (mode === 'advanced') return t;
  if (mode === 'text') return `o:"${t.replace(/"/g, '')}"`;
  if (mode === 'type') return t.split(/\s+/).map((w) => `t:${w}`).join(' ');
  return `name:"${t.replace(/"/g, '')}"`;
}

export default function SearchScreen() {
  const route = useRoute();
  // kept per screen: switching tabs (or an app reload) comes back to the same search
  const [q, setQ] = usePaneState('q', () => route.query.get('q') ?? '');
  const [mode, setMode] = usePaneState<Mode>('mode', () => (route.query.get('m') as Mode) || 'name');
  const owned = useOwned();
  const [focused, setFocused] = useState(false);
  const [results, setResults] = useState<{ cards: ScryfallCard[]; total: number; hasMore: boolean; page: number; query: string } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [apiSuggestions, setApiSuggestions] = useState<string[]>([]);
  const [recent, setRecent] = useLocalStorage<RecentCard[]>('recent-cards', []);
  const [hl, setHl] = useState(-1);
  const index = useNameIndex();
  const pricing = usePricing();
  const dq = useDebounced(q, 120);
  const inputRef = useRef<HTMLInputElement>(null);
  const hideList = useRef<ReturnType<typeof setTimeout>>(undefined);

  const localSuggestions = mode === 'name' && index && dq.trim().length >= 1 ? searchNames(index, dq, 10) : [];
  useEffect(() => {
    if (mode !== 'name' || index || dq.trim().length < 2) {
      setApiSuggestions([]);
      return;
    }
    let alive = true;
    autocomplete(dq)
      .then((s) => alive && setApiSuggestions(s.slice(0, 10)))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, [dq, index, mode]);
  const suggestions = index ? localSuggestions : apiSuggestions;
  useEffect(() => setHl(-1), [dq]);

  const runSearch = async (page = 1, query = buildQuery(mode, q)) => {
    if (!q.trim()) return;
    setLoading(true);
    setError(null);
    try {
      const res = await searchCards(query, page);
      setResults((prev) => ({
        cards: page > 1 && prev ? [...prev.cards, ...res.cards] : res.cards,
        total: res.total,
        hasMore: res.hasMore,
        page,
        query,
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setResults(null);
    } finally {
      setLoading(false);
    }
  };

  const openName = (name: string) => {
    inputRef.current?.blur();
    setFocused(false);
    navigate(`card/name/${encodeURIComponent(name)}`);
  };

  const onSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (mode === 'name' && hl >= 0 && suggestions[hl]) return openName(suggestions[hl]);
    inputRef.current?.blur();
    setFocused(false);
    navigate(`search?q=${encodeURIComponent(q)}&m=${mode}`, { replace: true });
    void runSearch(1);
  };

  useEffect(() => {
    // restore results when coming back to a search URL
    if (route.query.get('q') && !results) void runSearch(1, buildQuery((route.query.get('m') as Mode) || 'name', route.query.get('q')!));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const showSuggestions = focused && mode === 'name' && q.trim().length > 0 && suggestions.length > 0;

  return (
    <div className="screen">
      <div style={{ height: 'var(--safe-top)' }} />
      <div className="large-title">Search</div>
      <form onSubmit={onSubmit} role="search">
        <div className="search-box">
          <ISearch className="lead" />
          <input
            ref={inputRef}
            className="input"
            type="search"
            enterKeyHint="search"
            autoCapitalize="off"
            autoCorrect="off"
            spellCheck={false}
            placeholder={MODES.find((m) => m.value === mode)!.placeholder}
            aria-label="Search cards"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onFocus={() => {
              clearTimeout(hideList.current); // focus went away only for a moment (a tap on ✕)
              setFocused(true);
              ensureThumbs();
            }}
            onBlur={() => {
              hideList.current = setTimeout(() => setFocused(false), 180);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') setHl((h) => Math.min(suggestions.length - 1, h + 1));
              if (e.key === 'ArrowUp') setHl((h) => Math.max(-1, h - 1));
            }}
          />
          {q ? (
            <button type="button" className="icon-btn clear" aria-label="Clear search" onClick={() => { setQ(''); setResults(null); inputRef.current?.focus(); }}>
              <IX style={{ width: 18, height: 18 }} />
            </button>
          ) : null}
        </div>
      </form>
      <div className="chips" style={{ marginTop: 10 }}>
        {MODES.map((m) => (
          <button key={m.value} className={`chip ${mode === m.value ? 'active' : ''}`} onClick={() => setMode(m.value)}>
            {m.label}
          </button>
        ))}
      </div>

      {showSuggestions ? (
        <div className="list suggestions" role="listbox" aria-label="Suggestions">
          {suggestions.map((s, i) => (
            <button
              key={s}
              role="option"
              aria-selected={hl === i}
              className={`suggestion ${hl === i ? 'hl' : ''}`}
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => openName(s)}
            >
              <span className="rank">{i + 1}</span>
              <NameThumb name={s} />
              <span className="grow sugg-name">
                <Highlight text={s} query={q} />
              </span>
              <OwnedBadge info={infoForName(owned, s)} />
              <IChevron className="chev" />
            </button>
          ))}
        </div>
      ) : null}

      {!showSuggestions && loading && !results ? <Loading /> : null}
      {!showSuggestions && error ? <p className="err">{error}</p> : null}

      {!showSuggestions && results ? (
        <>
          <div className="section-title">
            <span>{results.total.toLocaleString()} cards</span>
          </div>
          {results.cards.length === 0 ? (
            <Empty title="No cards found">Try a different spelling or switch the search mode.</Empty>
          ) : (
            <div className="results-grid">
              {results.cards.map((c) => {
                const finish = finishesOf(c)[0];
                const v = pricing.value(snapFromCard(c), finish);
                return (
                  <button key={c.id} className="result" onClick={() => navigate(`card/${c.id}`)}>
                    <img className="card-img" src={cardImage(c, 'normal') ?? ''} alt={c.name} loading="lazy" />
                    <span className="tile-badge">
                      <OwnedBadge info={owned.byOracle.get(c.oracle_id ?? c.id)} />
                    </span>
                    <div className="nm ellipsis">{c.name}</div>
                    <div className="pr">{pricing.fmtOf(v)}</div>
                  </button>
                );
              })}
            </div>
          )}
          {results.hasMore ? (
            <button className="btn block" style={{ marginTop: 14 }} disabled={loading} onClick={() => runSearch(results.page + 1, results.query)}>
              {loading ? 'Loading…' : 'Load more'}
            </button>
          ) : null}
        </>
      ) : null}

      {!showSuggestions && !results && !loading && !q && recent.length > 0 ? (
        <>
          <div className="section-title">
            <span>Recently viewed</span>
            <button className="btn ghost sm" onClick={() => setRecent([])}>
              Clear
            </button>
          </div>
          <div className="results-grid">
            {recent.slice(0, 12).map((c) => (
              <button key={c.id} className="result" onClick={() => navigate(`card/${c.id}`)}>
                <img className="card-img" src={c.img ?? ''} alt={c.name} loading="lazy" />
                <span className="tile-badge">
                  <OwnedBadge info={infoForName(owned, c.name)} />
                </span>
                <div className="nm ellipsis">{c.name}</div>
              </button>
            ))}
          </div>
        </>
      ) : null}

      {!showSuggestions && !results && !loading && !q && recent.length === 0 ? (
        <Empty icon={<ISearch />} title="Find any Magic card">
          Start typing a card name — the 10 closest matches appear instantly, even with typos. Tap one to see every printing with TCGplayer Low, Mid and Market prices.
        </Empty>
      ) : null}
    </div>
  );
}
