import { useEffect, useMemo, useState } from 'react';
import { buildNameIndex, type NameIndex } from './fuzzy';
import { type PricedTotals, Pricing, totalsFor } from './pricing';
import { getCardNames } from './scryfall';
import { ensureStoreDb, useStore } from './store';
import type { CardList, Entry } from './types';

export function useDebounced<T>(value: T, ms = 150): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => setV(value), ms);
    return () => clearTimeout(t);
  }, [value, ms]);
  return v;
}

let indexPromise: Promise<NameIndex> | null = null;
let indexValue: NameIndex | null = null;
export function loadNameIndex(): Promise<NameIndex> {
  if (!indexPromise) {
    indexPromise = getCardNames().then((names) => {
      indexValue = buildNameIndex(names);
      return indexValue;
    });
    indexPromise.catch(() => {
      indexPromise = null;
    });
  }
  return indexPromise;
}

/** Local typo-tolerant index over every card name (null while loading). */
export function useNameIndex(): NameIndex | null {
  const [idx, setIdx] = useState<NameIndex | null>(indexValue);
  useEffect(() => {
    if (indexValue) return;
    let alive = true;
    loadNameIndex()
      .then((i) => alive && setIdx(i))
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);
  return idx;
}

export function useEntriesByList(): Map<string, Entry[]> {
  const entries = useStore((s) => s.entries);
  return useMemo(() => {
    const m = new Map<string, Entry[]>();
    for (const e of entries) {
      const arr = m.get(e.l);
      if (arr) arr.push(e);
      else m.set(e.l, [e]);
    }
    return m;
  }, [entries]);
}

/** The user's reference prices (main / second / currency); loads Card Kingdom + Cardmarket data on demand. */
export function usePricing(): Pricing {
  const main = useStore((s) => s.settings.mainPrice);
  const second = useStore((s) => s.settings.secondPrice);
  const currency = useStore((s) => s.settings.currency);
  const priceDb = useStore((s) => s.priceDb);
  const storeDb = useStore((s) => s.storeDb);
  const fx = useStore((s) => s.meta?.fx?.rates ?? null);
  const pricing = useMemo(
    () => new Pricing(main, second === 'none' ? null : second, currency, priceDb, storeDb, fx),
    [main, second, currency, priceDb, storeDb, fx],
  );
  useEffect(() => {
    if (pricing.needsStoreDb) ensureStoreDb();
  }, [pricing.needsStoreDb]);
  return pricing;
}

export function useListTotals(entries: Entry[] | undefined, boards?: string[]): PricedTotals {
  const pricing = usePricing();
  return useMemo(() => totalsFor(entries ?? [], pricing, { boards }), [entries, pricing, boards]);
}

/** oracle id → total owned copies across binders (lists and decks don't count as "owned"). */
export function useOwnedIndex(): Map<string, number> {
  const entries = useStore((s) => s.entries);
  const lists = useStore((s) => s.lists);
  return useMemo(() => {
    const binderIds = new Set(lists.filter((l) => l.type === 'binder').map((l) => l.id));
    const m = new Map<string, number>();
    for (const e of entries) if (binderIds.has(e.l)) m.set(e.oid, (m.get(e.oid) ?? 0) + e.qty);
    return m;
  }, [entries, lists]);
}

export const BINDER_COLORS = ['#338ced', '#e76624', '#00a888', '#d28e05', '#e24d8b', '#0aac23', '#9887ef', '#eb6263'];
export const listColor = (l: Pick<CardList, 'color'>) => BINDER_COLORS[Number.parseInt(l.color ?? '0', 10) % 8] ?? BINDER_COLORS[0];

export function useLocalStorage<T>(key: string, initial: T): [T, (v: T) => void] {
  const [v, setV] = useState<T>(() => {
    try {
      const s = localStorage.getItem(key);
      return s ? (JSON.parse(s) as T) : initial;
    } catch {
      return initial;
    }
  });
  const set = (nv: T) => {
    setV(nv);
    try {
      localStorage.setItem(key, JSON.stringify(nv));
    } catch {
      /* ignore quota */
    }
  };
  return [v, set];
}

export function useOnline(): boolean {
  const [online, setOnline] = useState(typeof navigator === 'undefined' ? true : navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}
