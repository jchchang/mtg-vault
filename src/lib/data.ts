/** Loads the daily static datasets (TCGplayer prices, store prices, special finishes, bracket data) published with the site. */
import type { BracketData } from './bracket';
import { idbGet, idbSet } from './idb';
import { PriceDB, type PriceFile } from './prices';
import type { FxRates } from './pricing';
import { StoreDB, type StoreFile } from './stores';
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
