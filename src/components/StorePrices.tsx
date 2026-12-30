import { useEffect, useState } from 'react';
import { usePricing } from '../lib/hooks';
import { PRICE_SOURCES, type PriceSource } from '../lib/pricing';
import { finishesOf, snapFromCard } from '../lib/scryfall';
import { ensureStoreDb, useStore } from '../lib/store';
import { cardKingdomUrl, cardmarketUrl, dragonShieldUrl, goldfishUrl, STORE_NAMES, type StoreId, tcgplayerUrl } from '../lib/stores';
import { type Finish, FINISH_LABEL, type ScryfallCard } from '../lib/types';
import { ICart, IExternal } from './icons';
import { Sheet } from './ui';

interface Row {
  store: StoreId;
  href: string;
  prices?: { label: string; source: PriceSource }[];
  /** price sites whose terms forbid copying their prices: link only */
  linkOnly?: boolean;
}

/**
 * Every reference price for one printing + finish, each with a link to that store's page for the exact printing
 * (add to cart there). Prices are shown in the user's currency.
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
    { store: 'mtggoldfish', href: goldfishUrl(card, finish), linkOnly: true },
    { store: 'dragonshield', href: dragonShieldUrl(card), linkOnly: true },
  ];
  const isRef = (s: PriceSource) => s === pricing.main || s === pricing.second;

  return (
    <div className="store-prices" data-testid="store-prices">
      {finishes.length > 1 ? (
        <div className="chips" style={{ marginBottom: 8 }}>
          {finishes.map((f) => (
            <button key={f} className={`chip ${finish === f ? 'active' : ''}`} onClick={() => setFinish(f)}>
              {FINISH_LABEL[f]}
            </button>
          ))}
        </div>
      ) : null}
      {rows.map((r) => (
        <div key={r.store} className="store-row">
          <div className="grow" style={{ minWidth: 0 }}>
            <div className="bold small">{STORE_NAMES[r.store]}</div>
            {r.linkOnly ? (
              <div className="tiny muted">Price on {STORE_NAMES[r.store]}'s site</div>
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
          <a
            className={`btn sm ${r.linkOnly ? '' : 'buy'}`}
            href={r.href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={`${r.linkOnly ? 'See price on' : 'Buy on'} ${STORE_NAMES[r.store]}`}
          >
            {r.linkOnly ? <IExternal style={{ width: 15, height: 15 }} /> : <ICart style={{ width: 16, height: 16 }} />}
            {r.linkOnly ? 'See' : 'Buy'}
          </a>
        </div>
      ))}
      <p className="tiny dim" style={{ margin: '8px 2px 0' }}>
        Buttons open this exact printing on each site, where you can add it to your cart. MTGGoldfish and Dragon Shield don't allow copying their
        prices, so they open on their own sites. Prices update daily; highlighted = your reference prices.
      </p>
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
