import { useEffect, useMemo, useState } from 'react';
import { usePricing } from '../lib/hooks';
import { PRICE_SOURCES, type Pricing } from '../lib/pricing';
import { priceFor } from '../lib/prices';
import { cardImage, finishesOf, getSets, type SetInfo, snapFromCard } from '../lib/scryfall';
import { finishLabel } from '../lib/treatments';
import type { ScryfallCard } from '../lib/types';
import { IExternal, IPlus } from './icons';
import { useOwned } from './Owned';
import { StorePricesSheet } from './StorePrices';
import { Empty, Loading } from './ui';

/**
 * TCGplayer LOW / MID / MARKET for every finish the printing exists in, each under its own name (Normal, Foil, Surge
 * Foil, Etched…), in the user's currency; plus a row for Card Kingdom / Cardmarket when the user picked one of them as
 * a reference price.
 */
export function PriceGrid({ card, pricing }: { card: ScryfallCard; pricing: Pricing }) {
  const finishes = finishesOf(card);
  const snap = snapFromCard(card);
  const tcg = finishes.map((f) => priceFor(snap, f, pricing.priceDb));
  const rows: { key: string; label: string; values: (number | null)[] }[] = (['low', 'mid', 'market'] as const).map((r) => ({
    key: r,
    label: r.toUpperCase(),
    values: tcg.map((p) => pricing.convert(p[r], 'USD')),
  }));
  for (const s of [pricing.main, pricing.second]) {
    if ((s === 'ck' || s === 'cm') && !rows.some((r) => r.key === s)) {
      rows.push({
        key: s,
        label: PRICE_SOURCES[s].short,
        values: finishes.map((f) => {
          const r = pricing.raw(snap, f, s);
          return pricing.convert(r.v, PRICE_SOURCES[s].cur);
        }),
      });
    }
  }
  return (
    <div className="price-grid" style={{ ['--cols' as string]: finishes.length }}>
      <span />
      {finishes.map((f) => (
        <span key={f} className={`h ${f}`}>
          {finishLabel(card, f)}
        </span>
      ))}
      {rows.map((row) => (
        <PriceRow key={row.key} row={row} pricing={pricing} />
      ))}
    </div>
  );
}

function PriceRow({ row, pricing }: { row: { key: string; label: string; values: (number | null)[] }; pricing: Pricing }) {
  return (
    <>
      <span className={`l ${row.key}`}>{row.label}</span>
      {row.values.map((v, i) => (
        <span key={i} className="v">
          {pricing.fmtOf(v, row.key === 'ck' || row.key === 'cm' ? row.key : null)}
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
  const pricing = usePricing();
  const [sets, setSets] = useState<Map<string, SetInfo> | null>(null);
  const [filter, setFilter] = useState('');
  const [sort, setSort] = useState<SortMode>('new');
  const [linksFor, setLinksFor] = useState<ScryfallCard | null>(null);
  const owned = useOwned();
  const oid = prints?.[0] ? (prints[0].oracle_id ?? prints[0].id) : undefined; // same key entries are stored with
  const have = oid ? owned.byOracle.get(oid) : undefined;

  useEffect(() => {
    getSets().then(setSets).catch(() => undefined);
  }, []);

  const shown = useMemo(() => {
    if (!prints) return [];
    const f = filter.trim().toLowerCase();
    let ps = f ? prints.filter((p) => p.set_name.toLowerCase().includes(f) || p.set.toLowerCase() === f) : prints;
    if (sort !== 'new') {
      // cheapest finish's main reference price; unpriced printings go last in both directions
      const val = (p: ScryfallCard) => {
        const snap = snapFromCard(p);
        return Math.min(...finishesOf(p).map((fi) => pricing.value(snap, fi) ?? Number.POSITIVE_INFINITY));
      };
      ps = [...ps].sort((a, b) => (sort === 'low' ? val(a) - val(b) : (Number.isFinite(val(b)) ? val(b) : -1) - (Number.isFinite(val(a)) ? val(a) : -1)));
    }
    return ps;
  }, [prints, filter, sort, pricing]);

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
        <span className="small muted" style={{ alignSelf: 'center' }}>Prices · sort:</span>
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
                {have?.bySid.get(p.id) ? (
                  <span className="have" data-testid="have-printing">
                    {have.ownedBySid.get(p.id) ? `Own ${have.ownedBySid.get(p.id)}` : `In lists ${have.bySid.get(p.id)}`}
                  </span>
                ) : null}
              </button>
              <PriceGrid card={p} pricing={pricing} />
              <div className="print-actions">
                <button className="icon-btn" aria-label={`Prices and links for ${p.set_name} #${p.collector_number}`} onClick={() => setLinksFor(p)}>
                  <IExternal />
                </button>
                <button className="icon-btn accent" aria-label={`Add ${p.set_name} #${p.collector_number}`} onClick={() => onAdd(p)}>
                  <IPlus />
                </button>
              </div>
            </div>
          ))}
        </div>
      ))}
      {prints && !shown.length ? <Empty title="No versions match that filter" /> : null}
      <p className="tiny dim" style={{ marginTop: 10 }}>
        LOW / MID / MARKET are TCGplayer prices{pricing.needsStoreDb ? ' · CK = Card Kingdom · CM = Cardmarket trend' : ''} (updated daily
        {pricing.priceDb?.asOf ? `, as of ${new Date(pricing.priceDb.asOf).toLocaleDateString()}` : ''}). Tap ↗ for every store's price and links to more
        details.
      </p>
      <StorePricesSheet card={linksFor} onClose={() => setLinksFor(null)} />
    </>
  );
}
