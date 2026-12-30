/**
 * Card Kingdom + Cardmarket prices (stores.json, built daily by scripts/build-data.mjs) and the links that open
 * a card's product page on each store / price site.
 */
import type { Finish, ScryfallCard } from './types';

export interface StoreFile {
  v: number;
  updated: string;
  ck: { source: string; asOf: string | null; count: number };
  cm: { source: string; asOf: string | null; count: number };
  /** Card Kingdom edition URL segments (index + 1 in rows) */
  eds: string[];
  /** URL suffixes after the slugified card name ("", "-foil", "-judge-foil", …) */
  sufs: string[];
  /** full Card Kingdom slugs that don't start with the card name, keyed "<tcgId>N" / "<tcgId>F" */
  ov: Record<string, string>;
  /** [dTcg, ckN, ckF, cmN, cmF, edN, sufN, edF, sufF, …] — cents (0 = n/a), delta-encoded TCGplayer product ids */
  r: number[];
}

const COLS = 9;

export interface StoreRow {
  tcg: number;
  /** Card Kingdom retail, USD */
  ckN: number | null;
  ckF: number | null;
  /** Cardmarket trend, EUR */
  cmN: number | null;
  cmF: number | null;
  edN: number;
  sufN: number;
  edF: number;
  sufF: number;
}

/** Decoded stores.json; lookups by TCGplayer product id (binary search over typed arrays). */
export class StoreDB {
  readonly updated: string;
  readonly ckAsOf: string | null;
  readonly cmAsOf: string | null;
  private ids: Int32Array;
  private vals: Int32Array;
  private eds: string[];
  private sufs: string[];
  private ov: Record<string, string>;

  constructor(f: StoreFile) {
    this.updated = f.updated;
    this.ckAsOf = f.ck?.asOf ?? null;
    this.cmAsOf = f.cm?.asOf ?? null;
    this.eds = f.eds;
    this.sufs = f.sufs;
    this.ov = f.ov ?? {};
    const n = Math.floor(f.r.length / COLS);
    this.ids = new Int32Array(n);
    this.vals = new Int32Array(n * (COLS - 1));
    let id = 0;
    for (let i = 0; i < n; i++) {
      id += f.r[i * COLS];
      this.ids[i] = id;
      for (let k = 1; k < COLS; k++) this.vals[i * (COLS - 1) + k - 1] = f.r[i * COLS + k];
    }
  }

  get(tcg: number | null | undefined): StoreRow | null {
    if (!tcg) return null;
    let lo = 0;
    let hi = this.ids.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const v = this.ids[mid];
      if (v === tcg) {
        const o = mid * (COLS - 1);
        const c = (x: number) => (x > 0 ? x / 100 : null);
        const a = this.vals;
        return { tcg, ckN: c(a[o]), ckF: c(a[o + 1]), cmN: c(a[o + 2]), cmF: c(a[o + 3]), edN: a[o + 4], sufN: a[o + 5], edF: a[o + 6], sufF: a[o + 7] };
      }
      if (v < tcg) lo = mid + 1;
      else hi = mid - 1;
    }
    return null;
  }

  /** Exact Card Kingdom product URL for this printing + finish, if Card Kingdom sells it. */
  ckUrl(row: StoreRow | null, cardName: string, foil: boolean): string | null {
    if (!row) return null;
    const ed = foil ? row.edF : row.edN;
    if (!ed) return null;
    const slug = this.ov[`${row.tcg}${foil ? 'F' : 'N'}`] ?? ckSlug(frontName(cardName)) + (this.sufs[foil ? row.sufF : row.sufN] ?? '');
    return `https://www.cardkingdom.com/mtg/${this.eds[ed - 1]}/${slug}`;
  }
}

const frontName = (name: string) => name.split(' // ')[0];
const enc = encodeURIComponent;

/** Card Kingdom URL slug. Must match ckSlug() in scripts/lib/stores.mjs (a test asserts they agree). */
export function ckSlug(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

type LinkCard = Pick<ScryfallCard, 'name' | 'set' | 'set_name' | 'set_type' | 'collector_number' | 'tcgplayer_id' | 'tcgplayer_etched_id' | 'cardmarket_id' | 'purchase_uris'>;

export type StoreId = 'tcgplayer' | 'cardkingdom' | 'cardmarket' | 'mtggoldfish' | 'dragonshield';

export const STORE_NAMES: Record<StoreId, string> = {
  tcgplayer: 'TCGplayer',
  cardkingdom: 'Card Kingdom',
  cardmarket: 'Cardmarket',
  mtggoldfish: 'MTGGoldfish',
  dragonshield: 'Dragon Shield',
};

/** TCGplayer product page (Add to cart there) for the exact printing + finish. */
export function tcgplayerUrl(card: LinkCard, finish: Finish): string {
  const id = finish === 'etched' ? (card.tcgplayer_etched_id ?? card.tcgplayer_id) : card.tcgplayer_id;
  if (!id) return `https://www.tcgplayer.com/search/magic/product?q=${enc(frontName(card.name))}`;
  return `https://www.tcgplayer.com/product/${id}?Printing=${finish === 'nonfoil' ? 'Normal' : 'Foil'}`;
}

/** Card Kingdom product page from stores.json, else a Card Kingdom search for the card. */
export function cardKingdomUrl(card: LinkCard, finish: Finish, db: StoreDB | null): string {
  const row = db?.get(finish === 'etched' ? (card.tcgplayer_etched_id ?? card.tcgplayer_id) : card.tcgplayer_id) ?? null;
  return (
    db?.ckUrl(row, card.name, finish !== 'nonfoil') ??
    `https://www.cardkingdom.com/catalog/search?search=header&filter%5Bname%5D=${enc(frontName(card.name))}`
  );
}

/** Cardmarket product page for the printing. */
export function cardmarketUrl(card: LinkCard): string {
  if (card.cardmarket_id) return `https://www.cardmarket.com/en/Magic/Products?idProduct=${card.cardmarket_id}`;
  return card.purchase_uris?.cardmarket ?? `https://www.cardmarket.com/en/Magic/Products/Search?searchString=${enc(frontName(card.name))}`;
}

// MTGGoldfish names these set types differently from Scryfall (e.g. "Secret Lair Drop"), so link to its search instead.
const GOLDFISH_SEARCH_SET_TYPES = new Set(['box', 'promo', 'token', 'memorabilia', 'funny', 'alchemy', 'minigame', 'vanguard', 'planechase', 'archenemy']);
const goldfishPart = (s: string) =>
  s
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9 -]/g, '')
    .trim()
    .replace(/\s+/g, '+');

/** MTGGoldfish price page for the printing (it redirects to its canonical URL), or its search for special sets. */
export function goldfishUrl(card: LinkCard, finish: Finish): string {
  if (!card.set_name || GOLDFISH_SEARCH_SET_TYPES.has(card.set_type ?? '')) {
    return `https://www.mtggoldfish.com/q?query_string=${enc(frontName(card.name))}`;
  }
  return `https://www.mtggoldfish.com/price/${goldfishPart(card.set_name)}${finish === 'nonfoil' ? '' : ':Foil'}/${goldfishPart(frontName(card.name))}`;
}

/** Dragon Shield MTG Card Manager page: /card/<set>_<collector number>_<NameWithoutPunctuation>. */
export function dragonShieldUrl(card: LinkCard): string {
  const name = frontName(card.name)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^A-Za-z0-9]/g, '');
  return `https://mtg.dragonshield.com/card/${card.set}_${card.collector_number}_${name}`;
}

/** TCGplayer Mass Entry: puts every listed card into a TCGplayer cart in one go. */
export function tcgMassEntryUrl(items: { qty: number; name: string }[]): string {
  const lines = items.map((i) => `${i.qty} ${frontName(i.name)}`).join('||');
  return `https://www.tcgplayer.com/massentry?productline=Magic&c=${enc(lines)}`;
}
