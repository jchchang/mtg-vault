/**
 * The Scan tab's "Scanned" list: cards read by the camera or from a photo, waiting to be added to a binder, deck or
 * list. Kept on this device (localStorage), so it survives switching tabs, app updates and relaunches.
 */
import { useSyncExternalStore } from 'react';
import { normalizeForSearch } from './fuzzy';
import { type InfoRead, pickPrinting, similarity } from './scan';
import { defaultFinish, getCollection, getNamed, getPrints, snapFromCard } from './scryfall';
import type { CardSnap, Finish, ScryfallCard } from './types';

/** how the printing was found: set code and collector number read from the card, one of them, or just the name */
export type ScanHow = 'printing' | 'partial' | 'name';

export interface ScannedCard {
  key: string;
  /** Scryfall printing id */
  sid: string;
  oid: string;
  name: string;
  set: string;
  setName: string;
  cn: string;
  qty: number;
  how: ScanHow;
  /** what it is priced and added as (missing on rows scanned before December 30, 2026: use scannedFinish) */
  finish?: Finish;
  /** last scanned (ms) */
  at: number;
  /** prices (TCGplayer ids, Scryfall prices) for the price column, and the special finish */
  c: Pick<CardSnap, 'tcg' | 'tcgE' | 'usd' | 'usdF' | 'usdE' | 'eur' | 'eurF' | 'rarity' | 'ft'>;
}

export const SCANNED_KEY = 'mtgvault:scanned';
export const MAX_SCANNED = 300;

export function scannedFromCard(card: ScryfallCard, how: ScanHow, now: number): ScannedCard {
  const s = snapFromCard(card);
  return {
    key: `${card.id}:${now.toString(36)}`,
    sid: card.id,
    oid: card.oracle_id ?? card.id,
    name: card.name,
    set: card.set,
    setName: card.set_name,
    cn: card.collector_number,
    qty: 1,
    how,
    finish: defaultFinish(card),
    at: now,
    c: { tcg: s.tcg, tcgE: s.tcgE, usd: s.usd, usdF: s.usdF, usdE: s.usdE, eur: s.eur, eurF: s.eurF, rarity: s.rarity, ft: s.ft },
  };
}

/** The finish of a scanned row. Rows from before it was stored: the one that has a price, as no price means "not made". */
export function scannedFinish(r: ScannedCard): Finish {
  if (r.finish) return r.finish;
  if (r.c.usd != null || r.c.eur != null) return 'nonfoil';
  return r.c.usdF != null || r.c.eurF != null ? 'foil' : r.c.usdE != null ? 'etched' : 'nonfoil';
}

/** Adds a scan to the top of the list; the same printing again becomes one more copy of the existing row. */
export function upsertScanned(list: readonly ScannedCard[], item: ScannedCard): { list: ScannedCard[]; row: ScannedCard } {
  const i = list.findIndex((x) => x.sid === item.sid);
  if (i < 0) {
    const next = [item, ...list].slice(0, MAX_SCANNED);
    return { list: next, row: item };
  }
  // a printing read from the card beats a guess from the name
  const prev = list[i];
  const row: ScannedCard = { ...prev, qty: prev.qty + item.qty, at: item.at, how: rank(item.how) > rank(prev.how) ? item.how : prev.how };
  return { list: [row, ...list.slice(0, i), ...list.slice(i + 1)], row };
}
const rank = (h: ScanHow) => (h === 'printing' ? 2 : h === 'partial' ? 1 : 0);

export function scannedTotals(list: readonly ScannedCard[]): { cards: number; rows: number } {
  return { cards: list.reduce((n, x) => n + x.qty, 0), rows: list.length };
}

// ---------------- store ----------------

function load(): ScannedCard[] {
  try {
    const v = JSON.parse(localStorage.getItem(SCANNED_KEY) ?? '[]');
    return Array.isArray(v) ? v.filter((x) => x && typeof x.sid === 'string' && typeof x.name === 'string' && x.qty > 0) : [];
  } catch {
    return [];
  }
}

let items: ScannedCard[] | null = null;
const subs = new Set<() => void>();
const get = () => (items ??= typeof localStorage === 'undefined' ? [] : load());

function set(next: ScannedCard[]) {
  items = next;
  try {
    localStorage.setItem(SCANNED_KEY, JSON.stringify(next));
  } catch {
    /* storage full: the list still works until the page closes */
  }
  subs.forEach((f) => f());
}

export function useScanned(): ScannedCard[] {
  return useSyncExternalStore(
    (f) => {
      subs.add(f);
      return () => subs.delete(f);
    },
    get,
    get,
  );
}

export function addScanned(card: ScryfallCard, how: ScanHow): ScannedCard {
  const { list, row } = upsertScanned(get(), scannedFromCard(card, how, Date.now()));
  set(list);
  return row;
}

export function setScannedQty(key: string, qty: number) {
  set(qty <= 0 ? get().filter((x) => x.key !== key) : get().map((x) => (x.key === key ? { ...x, qty } : x)));
}

/** Removes a row; returns a function that puts it back (Undo). */
export function removeScanned(key: string): () => void {
  const before = get();
  const i = before.findIndex((x) => x.key === key);
  if (i < 0) return () => undefined;
  const row = before[i];
  set(before.filter((x) => x.key !== key));
  return () => {
    const now = get();
    if (now.some((x) => x.key === key)) return;
    set([...now.slice(0, i), row, ...now.slice(i)]);
  };
}

/** Empties the list; returns Undo. */
export function clearScanned(): () => void {
  const before = get();
  set([]);
  return () => set([...before, ...get()]);
}

// ---------------- printing lookup ----------------

/** whether a card's name contains / resembles what was read on the title bar */
function nameAgrees(c: ScryfallCard, read: string): boolean {
  const want = normalizeForSearch(read);
  if (want.replace(/ /g, '').length < 4) return false;
  return [c.name, ...(c.card_faces ?? []).map((f) => f.name)].map(normalizeForSearch).some((n) => n.includes(want) || similarity(n, want) >= 0.6);
}

/**
 * The printing for a scanned name: the one the set code and collector number point to among the card's printings
 * (see pickPrinting). When they point to a printing this name never had, the name may be misread ("Charge" read off
 * Repair and Recharge with the start cut off): that printing is looked up and used if its name contains what was read.
 * Otherwise Scryfall's default printing of the name. Usually one rate-limited request per new card (the printings,
 * cached), as scanning a pile of cards quickly would otherwise run into Scryfall's limits.
 */
export async function resolvePrinting(name: string, info: InfoRead, readText = name): Promise<{ card: ScryfallCard; how: ScanHow }> {
  const hasInfo = info.codes.length > 0 || !!info.cn;
  let partial: { card: ScryfallCard; how: ScanHow } | null = null;
  if (hasInfo) {
    try {
      const prints = await getPrints({ name, oracle_id: undefined });
      const pick = pickPrinting(prints, info);
      if (pick?.how === 'printing') return { card: pick.print, how: 'printing' };
      if (pick) partial = { card: pick.print, how: 'partial' };
    } catch {
      /* printings unavailable (offline, or an unusual name): fall through */
    }
    if (!partial && info.cn && info.codes.length) {
      try {
        const found = await getCollection(info.codes.slice(0, 3).map((set) => ({ set: set.toLowerCase(), collector_number: info.cn! })));
        const hit = found.find((c): c is ScryfallCard => !!c && nameAgrees(c, readText));
        if (hit) return { card: hit, how: 'printing' };
      } catch {
        /* unknown set codes or offline */
      }
    }
    if (partial) return partial;
  }
  return { card: await getNamed(name), how: 'name' };
}
