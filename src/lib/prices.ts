import type { CardSnap, Entry, Finish } from './types';

export interface PriceFile {
  v: number;
  updated: string;
  asOf: string | null;
  n: number[];
  f: number[];
}

export interface PriceTriple {
  low: number | null;
  mid: number | null;
  market: number | null;
}

class Table {
  ids: Int32Array;
  vals: Int32Array;
  constructor(flat: number[]) {
    const count = Math.floor(flat.length / 4);
    this.ids = new Int32Array(count);
    this.vals = new Int32Array(count * 3);
    let id = 0;
    for (let i = 0; i < count; i++) {
      id += flat[i * 4];
      this.ids[i] = id;
      this.vals[i * 3] = flat[i * 4 + 1];
      this.vals[i * 3 + 1] = flat[i * 4 + 2];
      this.vals[i * 3 + 2] = flat[i * 4 + 3];
    }
  }
  get(productId: number): PriceTriple | null {
    let lo = 0;
    let hi = this.ids.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const v = this.ids[mid];
      if (v === productId) {
        const c = (x: number) => (x > 0 ? x / 100 : null);
        return { low: c(this.vals[mid * 3]), mid: c(this.vals[mid * 3 + 1]), market: c(this.vals[mid * 3 + 2]) };
      }
      if (v < productId) lo = mid + 1;
      else hi = mid - 1;
    }
    return null;
  }
}

/** Decoded TCGplayer price table (built daily by scripts/build-data.mjs). */
export class PriceDB {
  readonly updated: string;
  readonly asOf: string | null;
  private normal: Table;
  private foil: Table;
  constructor(file: PriceFile) {
    this.updated = file.updated;
    this.asOf = file.asOf;
    this.normal = new Table(file.n);
    this.foil = new Table(file.f);
  }
  get(productId: number | null | undefined, foil: boolean): PriceTriple | null {
    if (!productId) return null;
    return (foil ? this.foil : this.normal).get(productId);
  }
}

export interface EntryPrice extends PriceTriple {
  source: 'tcgplayer' | 'scryfall' | null;
}

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number.parseFloat(v) : typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** TCGplayer Low/Mid/Market for one printing+finish, falling back to Scryfall's (TCGplayer market) snapshot. */
export function priceFor(c: Pick<CardSnap, 'tcg' | 'tcgE' | 'usd' | 'usdF' | 'usdE'>, finish: Finish, db?: PriceDB | null): EntryPrice {
  const fallbackMarket =
    finish === 'nonfoil' ? num(c.usd) : finish === 'foil' ? num(c.usdF) : num(c.usdE) ?? num(c.usdF);
  if (db) {
    let t: PriceTriple | null = null;
    if (finish === 'etched') t = db.get(c.tcgE, true) ?? db.get(c.tcgE, false) ?? db.get(c.tcg, true);
    else t = db.get(c.tcg, finish === 'foil');
    if (t) {
      return { low: t.low, mid: t.mid, market: t.market ?? fallbackMarket ?? t.mid, source: 'tcgplayer' };
    }
  }
  return { low: null, mid: null, market: fallbackMarket, source: fallbackMarket != null ? 'scryfall' : null };
}

export interface Totals {
  cards: number;
  unique: number;
  market: number;
  low: number;
  /** entries where Low was unavailable and Market was used instead */
  lowFallbacks: number;
  unpriced: number;
  proxies: number;
  /** purchase price totals per ISO currency (ManaBox exports carry a currency per row, e.g. EUR) */
  paid: Record<string, number>;
}

export function computeTotals(entries: Entry[], db?: PriceDB | null, opts: { boards?: string[] } = {}): Totals {
  const t: Totals = { cards: 0, unique: 0, market: 0, low: 0, lowFallbacks: 0, unpriced: 0, proxies: 0, paid: {} };
  const seen = new Set<string>();
  for (const e of entries) {
    if (opts.boards && !opts.boards.includes(e.board)) continue;
    t.cards += e.qty;
    seen.add(e.oid || e.name);
    if (e.proxy) {
      t.proxies += e.qty;
      continue;
    }
    if (e.price) {
      const cur = (e.cur || 'USD').toUpperCase();
      t.paid[cur] = (t.paid[cur] ?? 0) + e.price * e.qty;
    }
    const p = priceFor(e.c, e.finish, db);
    const market = p.market ?? p.mid ?? p.low;
    if (market == null) {
      t.unpriced += e.qty;
      continue;
    }
    t.market += market * e.qty;
    if (p.low != null) t.low += p.low * e.qty;
    else {
      t.low += market * e.qty;
      t.lowFallbacks += e.qty;
    }
  }
  t.unique = seen.size;
  return t;
}

export function formatUSD(v: number | null | undefined, opts: { compact?: boolean } = {}): string {
  if (v == null || !Number.isFinite(v)) return '—';
  if (opts.compact && Math.abs(v) >= 10000) {
    return `$${(v / 1000).toFixed(Math.abs(v) >= 100000 ? 0 : 1)}k`;
  }
  return v.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Formats an amount in any ISO 4217 currency; malformed codes from imported files fall back to "1.00 XYZ". */
export function formatMoney(v: number, currency: string): string {
  if (currency === 'USD') return formatUSD(v);
  try {
    return v.toLocaleString('en-US', { style: 'currency', currency });
  } catch {
    return `${v.toFixed(2)} ${currency}`;
  }
}

/** "$3.00 + €1.16" — one amount per purchase currency, USD first; null when nothing has a purchase price. */
export function formatPaid(paid: Record<string, number>): string | null {
  const parts = Object.entries(paid)
    .filter(([, v]) => v > 0)
    .sort(([a], [b]) => (a === 'USD' ? -1 : b === 'USD' ? 1 : a.localeCompare(b)))
    .map(([cur, v]) => formatMoney(v, cur));
  return parts.length ? parts.join(' + ') : null;
}
