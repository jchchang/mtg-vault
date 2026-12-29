import { useEffect, useMemo, useState } from 'react';
import { formatUSD, priceFor } from '../lib/prices';
import { cardImage, finishesOf, getSets, type SetInfo, snapFromCard } from '../lib/scryfall';
import { useStore } from '../lib/store';
import type { Finish, ScryfallCard } from '../lib/types';
import { IPlus } from './icons';
import { Empty, Loading } from './ui';

export const FINISH_LABEL: Record<Finish, string> = { nonfoil: 'Normal', foil: 'Foil', etched: 'Etched' };

/** TCGplayer LOW / MID / MARKET for every finish the printing exists in. */
export function PriceGrid({ card }: { card: ScryfallCard }) {
  const db = useStore((s) => s.priceDb);
  const finishes = finishesOf(card);
  const snap = snapFromCard(card);
  const prices = finishes.map((f) => priceFor(snap, f, db));
  return (
    <div className="price-grid" style={{ ['--cols' as string]: finishes.length }}>
      <span />
      {finishes.map((f) => (
        <span key={f} className={`h ${f}`}>
          {FINISH_LABEL[f]}
        </span>
      ))}
      {(['low', 'mid', 'market'] as const).map((row) => (
        <PriceRow key={row} row={row} values={prices.map((p) => p[row])} />
      ))}
    </div>
  );
}

function PriceRow({ row, values }: { row: 'low' | 'mid' | 'market'; values: (number | null)[] }) {
  return (
    <>
      <span className={`l ${row}`}>{row.toUpperCase()}</span>
      {values.map((v, i) => (
        <span key={i} className="v">
          {formatUSD(v)}
        </span>
      ))}
    </>
  );
}

type SortMode = 'new' | 'low' | 'high';
const SORTS: [SortMode, string][] = [
  ['new', 'Newest'],
  ['low', 'Cheapest'],
  ['high', 'Priciest'],
];

/**
 * Every printing of a card grouped by set, with TCGplayer prices per finish, a set filter and sorting.
 * Shared by the card page and the "Add card by name" version picker, so both show the same versions and prices.
 */
export function VersionList({
  prints,
  selectedId,
  onAdd,
  onSelect,
}: {
  /** null while loading */
  prints: ScryfallCard[] | null;
  /** printing to highlight (the one shown on the card page) */
  selectedId?: string;
  /** the + button of a printing */
  onAdd: (p: ScryfallCard) => void;
  /** tapping a printing's image; defaults to onAdd */
  onSelect?: (p: ScryfallCard) => void;
}) {
  const db = useStore((s) => s.priceDb);
  const [sets, setSets] = useState<Map<string, SetInfo> | null>(null);
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<SortMode>('new');

  useEffect(() => {
    getSets().then(setSets).catch(() => undefined);
  }, []);

  const shown = useMemo(() => {
    if (!prints) return [];
    const f = filter.trim().toLowerCase();
    let ps = f ? prints.filter((p) => p.set_name.toLowerCase().includes(f) || p.set.toLowerCase() === f) : prints;
    if (sort !== 'new') {
      // cheapest finish's market price; unpriced printings go last in both directions
      const val = (p: ScryfallCard) => {
        const snap = snapFromCard(p);
        return Math.min(...finishesOf(p).map((fi) => priceFor(snap, fi, db).market ?? Number.POSITIVE_INFINITY));
      };
      ps = [...ps].sort((a, b) => (sort === 'low' ? val(a) - val(b) : (Number.isFinite(val(b)) ? val(b) : -1) - (Number.isFinite(val(a)) ? val(a) : -1)));
    }
    return ps;
  }, [prints, filter, sort, db]);

  // group consecutive printings by set (only when sorted by date)
  const groups: { set: string; name: string; items: ScryfallCard[] }[] = [];
  for (const p of shown) {
    const g = groups[groups.length - 1];
    if (sort === 'new' && g && g.set === p.set) g.items.push(p);
    else groups.push({ set: p.set, name: p.set_name, items: [p] });
  }

  return (
    <>
      <div className="row" style={{ marginTop: 12 }}>
        <input className="input" placeholder="Filter sets" value={filter} onChange={(e) => setFilter(e.target.value)} aria-label="Filter versions by set" />
      </div>
      <div className="chips" style={{ marginTop: 8 }}>
        <span className="small muted" style={{ alignSelf: 'center' }}>TCGplayer prices · sort:</span>
        {SORTS.map(([v, l]) => (
          <button key={v} className={`chip ${sort === v ? 'active' : ''}`} onClick={() => setSort(v)}>
            {l}
          </button>
        ))}
      </div>
      {!prints ? <Loading /> : null}
      {groups.map((g, gi) => (
        <div key={`${g.set}-${gi}`}>
          <div className="set-header">
            {sets?.get(g.set)?.icon ? <img src={sets.get(g.set)!.icon} alt="" /> : null}
            <span className="ellipsis">{g.name}</span>
            <span className="code">({g.set.toUpperCase()})</span>
          </div>
          {g.items.map((p) => (
            <div key={p.id} className={`print ${p.id === selectedId ? 'selected' : ''}`}>
              <button className="thumb-wrap" onClick={() => (onSelect ?? onAdd)(p)} aria-label={`${onSelect ? 'Show' : 'Choose'} ${p.set_name} #${p.collector_number}`}>
                <img className="thumb lg" src={cardImage(p, 'small') ?? ''} alt="" loading="lazy" />
                <span className="cn">#{p.collector_number}</span>
              </button>
              <PriceGrid card={p} />
              <button className="icon-btn accent" aria-label={`Add ${p.set_name} #${p.collector_number}`} onClick={() => onAdd(p)}>
                <IPlus />
              </button>
            </div>
          ))}
        </div>
      ))}
      {prints && !shown.length ? <Empty title="No versions match that filter" /> : null}
      <p className="tiny dim" style={{ marginTop: 10 }}>
        LOW / MID / MARKET are TCGplayer prices (updated daily{db?.asOf ? `, as of ${new Date(db.asOf).toLocaleDateString()}` : ''}).
      </p>
    </>
  );
}
