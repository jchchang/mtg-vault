import { type ReactNode, useEffect, useId, useState } from 'react';
import { usePricing } from '../lib/hooks';
import { PRICE_SOURCES, type PriceSource } from '../lib/pricing';
import { finishesOf, snapFromCard } from '../lib/scryfall';
import { ensureStoreDb, useStore } from '../lib/store';
import { cardKingdomUrl, cardmarketUrl, dragonShieldUrl, goldfishUrl, scryfallUrl, STORE_NAMES, type StoreId, tcgplayerUrl } from '../lib/stores';
import { finishLabel, PLAIN } from '../lib/treatments';
import type { Finish, ScryfallCard } from '../lib/types';
import { IChevron, IExternal } from './icons';
import { Sheet } from './ui';

interface Row {
  store: StoreId;
  href: string;
  prices?: { label: string; source: PriceSource }[];
  /** sites shown as a link only: their prices can't be copied (MTGGoldfish, Dragon Shield) or they are not shops */
  note?: string;
}

/**
 * Every reference price for one printing + finish, each with a link to that site's page for the exact printing
 * (for more details). Prices are shown in the user's currency.
 */
export function StorePrices({ card, finish: initial }: { card: ScryfallCard; finish?: Finish }) {
  const pricing = usePricing();
  const storeDb = useStore((s) => s.storeDb);
  const finishes = finishesOf(card);
  const pick = (f?: Finish) => (f && finishes.includes(f) ? f : finishes[0]);
  const [finish, setFinish] = useState<Finish>(pick(initial));
  useEffect(() => ensureStoreDb(), []);
  useEffect(() => setFinish(pick(initial)), [card.id, initial]); // eslint-disable-line react-hooks/exhaustive-deps

  const snap = snapFromCard(card);
  // exact prices only — no "Low missing, show Market instead" here
  const exact = (s: PriceSource) => {
    const r = pricing.raw(snap, finish, s);
    return r.fallback ? null : pricing.convert(r.v, PRICE_SOURCES[s].cur);
  };
  const rows: Row[] = [
    { store: 'tcgplayer', href: tcgplayerUrl(card, finish), prices: [{ label: 'Low', source: 'tcg_low' }, { label: 'Mid', source: 'tcg_mid' }, { label: 'Market', source: 'tcg_market' }] },
    { store: 'cardkingdom', href: cardKingdomUrl(card, finish, storeDb), prices: [{ label: 'Retail', source: 'ck' }] },
    { store: 'cardmarket', href: cardmarketUrl(card), prices: [{ label: 'Trend', source: 'cm' }] },
    { store: 'mtggoldfish', href: goldfishUrl(card, finish), note: "Price on MTGGoldfish's site" },
    { store: 'dragonshield', href: dragonShieldUrl(card), note: "Price on Dragon Shield's site" },
    { store: 'scryfall', href: scryfallUrl(card), note: 'Rules, rulings, legality, every printing' },
  ];
  const isRef = (s: PriceSource) => s === pricing.main || s === pricing.second;

  return (
    <div className="store-prices" data-testid="store-prices">
      {finishes.length > 1 ? (
        <div className="chips" style={{ marginBottom: 8 }}>
          {finishes.map((f) => (
            <button key={f} className={`chip ${finish === f ? 'active' : ''}`} onClick={() => setFinish(f)}>
              {finishLabel(card, f)}
            </button>
          ))}
        </div>
      ) : finishLabel(card, finish) !== PLAIN.nonfoil ? (
        // nothing to choose, but say which finish these prices are for
        <div className="chips" style={{ marginBottom: 8 }}>
          <span className="chip static">{finishLabel(card, finish)}</span>
        </div>
      ) : null}
      {rows.map((r) => (
        <div key={r.store} className="store-row">
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="bold small">{STORE_NAMES[r.store]}</div>
            {r.note ? (
              <div className="tiny muted">{r.note}</div>
            ) : (
              <div className="store-vals tnum">
                {r.prices!.map((p) => (
                  <span key={p.source} className={isRef(p.source) ? 'ref' : ''}>
                    <span className="lbl">{p.label}</span> {r.store === 'cardkingdom' && !storeDb ? '…' : pricing.fmt(exact(p.source))}
                  </span>
                ))}
              </div>
            )}
          </div>
          <a className="btn sm" href={r.href} target="_blank" rel="noopener noreferrer" aria-label={`Open on ${STORE_NAMES[r.store]}`}>
            <IExternal style={{ width: 15, height: 15 }} />
            Open
          </a>
        </div>
      ))}
      <p className="tiny dim" style={{ margin: '8px 2px 0' }}>
        Open shows this exact printing on each site for more details. MTGGoldfish and Dragon Shield don't allow copying their prices, so see
        them on their sites. Prices update daily; highlighted = your reference prices.
      </p>
    </div>
  );
}

/**
 * "Prices & links" as every card view has it: one row, closed until tapped. The store list, and with it the Card Kingdom
 * table it downloads, is only there while the row is open.
 */
export function PricesPanel({
  open,
  onToggle,
  sub = 'TCGplayer, Card Kingdom, Cardmarket and more',
  main,
  children,
}: {
  open: boolean;
  onToggle: () => void;
  /** small print under the title; the sites inside if not given */
  sub?: ReactNode;
  /** right end of the row: the main price, where the screen doesn't show it anyway */
  main?: ReactNode;
  /** the StorePrices */
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className={`panel prices-panel${open ? ' open' : ''}`} style={{ marginTop: 12 }}>
      <h3 className="prices-h">
        <button type="button" className="prices-head" aria-expanded={open} aria-controls={id} onClick={onToggle}>
          <span className="prices-title">
            <span>Prices &amp; links</span>
            <span className="tiny muted prices-set">{sub}</span>
          </span>
          {main ? (
            <span className="prices-main" data-testid="prices-main">
              {main}
            </span>
          ) : null}
          <IChevron className="chev" />
        </button>
      </h3>
      <div id={id} className="prices-body" hidden={!open}>
        {open ? children : null}
      </div>
    </div>
  );
}

export function StorePricesSheet({ card, finish, onClose }: { card: ScryfallCard | null; finish?: Finish; onClose: () => void }) {
  if (!card) return null;
  return (
    <Sheet open onClose={onClose} title={`${card.name.split(' // ')[0]} · ${card.set.toUpperCase()} #${card.collector_number}`}>
      <StorePrices card={card} finish={finish} />
    </Sheet>
  );
}
