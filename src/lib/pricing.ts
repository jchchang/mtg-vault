/**
 * User-selectable reference prices (like ManaBox): a main price, an optional second price and a display currency.
 * Sources: TCGplayer Market / Low / Mid (prices.json), Card Kingdom retail and Cardmarket trend (stores.json).
 * MTGGoldfish and Dragon Shield forbid copying their prices, so they are links only (src/lib/stores.ts).
 */
import { computeTotals, formatUSD, type PriceDB, priceFor, type Totals } from './prices';
import type { DataMeta } from './data';
import type { StoreDB } from './stores';
import type { CardSnap, Entry, Finish } from './types';

export type PriceSource = 'tcg_market' | 'tcg_low' | 'tcg_mid' | 'ck' | 'cm';
export type Currency = 'USD' | 'TWD' | 'EUR';

export const PRICE_SOURCES: Record<PriceSource, { label: string; short: string; cur: 'USD' | 'EUR'; store: 'tcgplayer' | 'cardkingdom' | 'cardmarket' }> = {
  tcg_market: { label: 'TCGplayer Market', short: 'Mkt', cur: 'USD', store: 'tcgplayer' },
  tcg_low: { label: 'TCGplayer Low', short: 'Low', cur: 'USD', store: 'tcgplayer' },
  tcg_mid: { label: 'TCGplayer Mid', short: 'Mid', cur: 'USD', store: 'tcgplayer' },
  ck: { label: 'Card Kingdom', short: 'CK', cur: 'USD', store: 'cardkingdom' },
  cm: { label: 'Cardmarket Trend', short: 'CM', cur: 'EUR', store: 'cardmarket' },
};
export const PRICE_SOURCE_ORDER: PriceSource[] = ['tcg_market', 'tcg_low', 'tcg_mid', 'ck', 'cm'];

export const CURRENCIES: Record<Currency, string> = { USD: 'US$', TWD: 'NT$', EUR: '€' };

/** Rates relative to USD (1 USD = rates[X] X). */
export type FxRates = Partial<Record<'USD' | 'TWD' | 'EUR' | 'JPY', number>>;
/** Only used until meta.json (daily rates) has loaded once. */
const FALLBACK_FX: FxRates = { USD: 1, TWD: 32.5, EUR: 0.93, JPY: 155 };

type PriceSnap = Pick<CardSnap, 'tcg' | 'tcgE' | 'usd' | 'usdF' | 'usdE' | 'eur' | 'eurF'>;

const num = (v: unknown): number | null => {
  const n = typeof v === 'string' ? Number.parseFloat(v) : typeof v === 'number' ? v : Number.NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};

/** Formats an amount in the display currency: $1,234.56 · NT$40,742 · €1.23 (compact: $12.3k). */
export function formatIn(v: number | null | undefined, cur: Currency, opts: { compact?: boolean } = {}): string {
  if (v == null || !Number.isFinite(v)) return '—';
  if (cur === 'USD') return formatUSD(v, opts);
  const sym = CURRENCIES[cur];
  const abs = Math.abs(v);
  const sign = v < 0 ? '-' : '';
  if (opts.compact) {
    // NT$ amounts are ~33× larger than US$: compact from NT$100k, whole thousands only
    if (cur === 'TWD' && abs >= 100000) return `${sign}${sym}${Math.round(abs / 1000).toLocaleString('en-US')}k`;
    if (cur === 'EUR' && abs >= 10000) return `${sign}${sym}${(abs / 1000).toFixed(abs >= 100000 ? 0 : 1)}k`;
  }
  const digits = cur === 'TWD' ? 0 : 2;
  return `${sign}${sym}${abs.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })}`;
}

/** When the data behind a price source was published (ISO), from meta.json. */
export function priceAsOf(meta: Pick<DataMeta, 'prices' | 'stores'> | null | undefined, source: PriceSource): string | null {
  if (!meta) return null;
  const store = source === 'ck' || source === 'cm';
  const v = (source === 'ck' ? meta.stores?.ck.asOf : source === 'cm' ? meta.stores?.cm.asOf : meta.prices?.asOf) ?? (store ? meta.stores?.updated : meta.prices?.updated) ?? null;
  if (!v) return null;
  // Card Kingdom writes "2026-12-29 16:11:36" (no time zone): make it ISO so every browser, Safari included, can read it
  return /^\d{4}-\d\d-\d\d \d\d:\d\d(:\d\d)?$/.test(v) ? `${v.replace(' ', 'T')}Z` : v;
}

/** Prices are refreshed several times a day; older than this means the refresh has stopped. */
export const STALE_AFTER_MS = 2 * 86400e3;
export function isStale(asOf: string | null, now = Date.now()): boolean {
  const t = asOf ? Date.parse(asOf) : Number.NaN;
  return Number.isFinite(t) && now - t > STALE_AFTER_MS;
}

export class Pricing {
  constructor(
    readonly main: PriceSource,
    readonly second: PriceSource | null,
    readonly currency: Currency,
    readonly priceDb: PriceDB | null,
    readonly storeDb: StoreDB | null,
    readonly fx: FxRates | null,
  ) {}

  /** Whether Card Kingdom / Cardmarket data (stores.json) is needed for the chosen prices. */
  get needsStoreDb(): boolean {
    return [this.main, this.second].some((s) => s === 'ck' || s === 'cm');
  }

  /** Price in the source's own currency. `fallback` = the exact TCGplayer price was missing and another one was used. */
  raw(c: PriceSnap, finish: Finish, source: PriceSource): { v: number | null; fallback: boolean } {
    if (source === 'ck' || source === 'cm') {
      const rows = finish === 'etched' ? [this.storeDb?.get(c.tcgE), this.storeDb?.get(c.tcg)] : [this.storeDb?.get(c.tcg)];
      for (const row of rows) {
        if (!row) continue;
        const v = source === 'ck' ? (finish === 'nonfoil' ? row.ckN : row.ckF) : finish === 'nonfoil' ? row.cmN : row.cmF;
        if (v != null) return { v, fallback: false };
      }
      // Cardmarket: the Scryfall snapshot taken when the card was added (same source, older)
      if (source === 'cm') return { v: finish === 'nonfoil' ? num(c.eur) : num(c.eurF), fallback: false };
      return { v: null, fallback: false };
    }
    const p = priceFor(c, finish, this.priceDb);
    if (source === 'tcg_market') {
      const v = p.market ?? p.mid ?? p.low;
      return { v, fallback: p.market == null && v != null };
    }
    if (source === 'tcg_low') {
      const v = p.low ?? p.market ?? p.mid;
      return { v, fallback: p.low == null && v != null };
    }
    const v = p.mid ?? p.market;
    return { v, fallback: p.mid == null && v != null };
  }

  convert(v: number | null | undefined, from: 'USD' | 'EUR'): number | null {
    if (v == null) return null;
    if (from === this.currency) return v;
    const fx = this.fx?.[from] && this.fx?.[this.currency] ? this.fx : FALLBACK_FX;
    return (v / (fx[from] ?? 1)) * (fx[this.currency] ?? 1);
  }

  /** Price of one copy in the display currency. */
  value(c: PriceSnap, finish: Finish, source: PriceSource = this.main): number | null {
    return this.convert(this.raw(c, finish, source).v, PRICE_SOURCES[source].cur);
  }

  fmt(v: number | null | undefined, opts: { compact?: boolean } = {}): string {
    return formatIn(v, this.currency, opts);
  }

  /** True while Card Kingdom / Cardmarket prices (stores.json) are still downloading for `source`. */
  pending(source: PriceSource | null = this.main): boolean {
    return (source === 'ck' || source === 'cm') && this.storeDb == null;
  }

  /** Formats a price or total of `source`: "…" while that store's prices are still loading, never a misleading 0. */
  fmtOf(v: number | null | undefined, source: PriceSource | null = this.main, opts: { compact?: boolean } = {}): string {
    return this.pending(source) ? '…' : this.fmt(v, opts);
  }

  label(source: PriceSource = this.main): string {
    return PRICE_SOURCES[source].label;
  }
}

export interface PricedTotals extends Totals {
  /** totals of the main / second price in the display currency */
  main: number;
  second: number;
  /** copies with no main price (counted as 0) */
  mainMissing: number;
  /** copies whose second price fell back to another price / is missing */
  secondFallbacks: number;
}

/** TCGplayer totals (USD, kept for value history) plus the user's main/second prices in their currency. */
export function totalsFor(entries: Entry[], pricing: Pricing, opts: { boards?: string[] } = {}): PricedTotals {
  const t: PricedTotals = { ...computeTotals(entries, pricing.priceDb, opts), main: 0, second: 0, mainMissing: 0, secondFallbacks: 0 };
  for (const e of entries) {
    if ((opts.boards && !opts.boards.includes(e.board)) || e.proxy) continue;
    const m = pricing.value(e.c, e.finish, pricing.main);
    if (m == null) t.mainMissing += e.qty;
    else t.main += m * e.qty;
    if (pricing.second) {
      const r = pricing.raw(e.c, e.finish, pricing.second);
      const s = pricing.convert(r.v, PRICE_SOURCES[pricing.second].cur);
      if (s == null || r.fallback) t.secondFallbacks += e.qty;
      if (s != null) t.second += s * e.qty;
    }
  }
  return t;
}
