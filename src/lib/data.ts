/** Loads the daily static datasets (TCGplayer prices, store prices, special finishes, bracket data, name → picture) published with the site. */
import type { BracketData } from './bracket';
import { idbGet, idbSet } from './idb';
import { PriceDB, type PriceFile } from './prices';
import type { FxRates } from './pricing';
import { StoreDB, type StoreFile } from './stores';
import { ThumbDB } from './thumbs';
import { TreatmentDB, type TreatmentFile } from './treatments';

export interface DataMeta {
  built: string;
  prices: { updated: string; asOf: string | null; count: { normal: number; foil: number } };
  bracket: { updated: string; counts: Record<string, number> };
  stores?: { updated: string; fresh: boolean; ck: { asOf: string | null; count: number }; cm: { asOf: string | null; count: number } };
  treatments?: { updated: string; count: number };
  fx?: { source: string; sourceUrl?: string; date: string; rates: FxRates; fresh?: boolean };
}

const BASE = `${import.meta.env.BASE_URL}data/`;

async function fetchJson<T>(url: string): Promise<T> {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  return res.json() as Promise<T>;
}

export async function loadMeta(): Promise<DataMeta | null> {
  try {
    const meta = await fetchJson<DataMeta>(`${BASE}meta.json?t=${Math.floor(Date.now() / 60000)}`);
    void idbSet('data:meta', meta);
    return meta;
  } catch {
    return (await idbGet<DataMeta>('data:meta'))?.v ?? null;
  }
}

async function loadVersioned<T>(name: string, version: string | undefined): Promise<T | null> {
  const key = `data:${name}`;
  const hit = await idbGet<T>(key);
  if (hit && (!version || hit.tag === version)) return hit.v;
  try {
    const v = await fetchJson<T>(`${BASE}${name}.json?v=${encodeURIComponent(version ?? String(Date.now()))}`);
    void idbSet(key, v, version);
    return v;
  } catch {
    return hit?.v ?? null;
  }
}

export async function loadPriceDB(meta: DataMeta | null): Promise<PriceDB | null> {
  const file = await loadVersioned<PriceFile>('prices', meta?.prices.updated);
  return file ? new PriceDB(file) : null;
}

export async function loadBracketData(meta: DataMeta | null): Promise<BracketData | null> {
  return loadVersioned<BracketData>('bracket', meta?.bracket.updated);
}

export async function loadTreatmentDB(meta: DataMeta | null): Promise<TreatmentDB | null> {
  const file = await loadVersioned<TreatmentFile>('treatments', meta?.treatments?.updated);
  return file ? new TreatmentDB(file) : null;
}

export async function loadStoreDB(meta: DataMeta | null): Promise<StoreDB | null> {
  const file = await loadVersioned<StoreFile>('stores', meta?.stores?.updated);
  return file ? new StoreDB(file) : null;
}

/** the card names in the type-ahead lists are refreshed as often (getCardNames) */
const THUMBS_MAX_AGE = 3 * 86400e3;

/**
 * Name → picture for the type-ahead lists. Hands over this device's copy at once, then a new one if that is missing or
 * older than 3 days. Rejects only when there is nothing to show.
 */
export async function loadThumbDB(use: (db: ThumbDB) => void): Promise<void> {
  const key = 'data:thumbs';
  let have = false;
  const hit = await idbGet<ArrayBuffer>(key);
  if (hit) {
    try {
      use(new ThumbDB(hit.v));
      have = true;
      if (Date.now() - hit.t < THUMBS_MAX_AGE) return;
    } catch {
      /* damaged copy: download it again */
    }
  }
  try {
    const res = await fetch(`${BASE}thumbs.bin`, { cache: 'no-cache' });
    if (!res.ok) throw new Error(`${res.status} thumbs.bin`);
    const file = await res.arrayBuffer();
    use(new ThumbDB(file));
    void idbSet(key, file);
  } catch (e) {
    if (!have) throw e;
  }
}
