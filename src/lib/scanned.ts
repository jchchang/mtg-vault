/**
 * The Scan tab's "Scanned" list: cards read by the camera or from a photo, waiting to be added to a binder, deck or
 * list. Kept on this device (localStorage), so it survives switching tabs, app updates and relaunches.
 */
import { useSyncExternalStore } from 'react';
import { defaultFinish, getNamed, getPrinting, NotFoundError, snapFromCard } from './scryfall';
import type { CardSnap, Finish, ScryfallCard } from './types';
import type { Found } from './vision/tracker';

/** what is known about the printing: exactly which one it is, the likeliest of a few, or just the card's name */
export type ScanHow = 'printing' | 'partial' | 'name';

/** what the scanner saw besides the card itself */
export interface Seen {
  /** the star (foil) or dot (normal) after the set code */
  finish?: 'foil' | 'nonfoil' | null;
  /** the likeliest printings, when it isn't certain which one it is */
  maybe?: { set: string; cn: string }[];
}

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
  /** the printings to choose from, the likeliest first, while it isn't certain which one it is */
  maybe?: { set: string; cn: string }[];
  /** prices (TCGplayer ids, Scryfall prices) for the price column, and the special finish */
  c: Pick<CardSnap, 'tcg' | 'tcgE' | 'usd' | 'usdF' | 'usdE' | 'eur' | 'eurF' | 'rarity' | 'ft'>;
}

export const SCANNED_KEY = 'mtgvault:scanned';
export const MAX_SCANNED = 300;

/** The finish that was seen, if this printing is made in it. */
function finishFrom(card: ScryfallCard, seen: Seen['finish']): Finish {
  const made = card.finishes ?? [];
  const shiny = made.find((f) => f === 'foil') ?? made.find((f) => f === 'etched');
  return seen === 'foil' && shiny ? (shiny as Finish) : defaultFinish(card);
}

export function scannedFromCard(card: ScryfallCard, how: ScanHow, now: number, seen: Seen = {}): ScannedCard {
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
    finish: finishFrom(card, seen.finish),
    at: now,
    ...(how === 'partial' && seen.maybe && seen.maybe.length > 1 && { maybe: seen.maybe }),
    c: { tcg: s.tcg, tcgE: s.tcgE, usd: s.usd, usdF: s.usdF, usdE: s.usdE, eur: s.eur, eurF: s.eurF, rarity: s.rarity, ft: s.ft },
  };
}

/** The finish of a scanned row. Rows from before it was stored: the one that has a price, as no price means "not made". */
export function scannedFinish(r: ScannedCard): Finish {
  if (r.finish) return r.finish;
  if (r.c.usd != null || r.c.eur != null) return 'nonfoil';
  return r.c.usdF != null || r.c.eurF != null ? 'foil' : r.c.usdE != null ? 'etched' : 'nonfoil';
}

/** Adds a scan to the top of the list; the same printing in the same finish again becomes one more copy of the existing row. */
export function upsertScanned(list: readonly ScannedCard[], item: ScannedCard): { list: ScannedCard[]; row: ScannedCard } {
  const i = list.findIndex((x) => x.sid === item.sid && scannedFinish(x) === scannedFinish(item));
  if (i < 0) {
    const next = [item, ...list].slice(0, MAX_SCANNED);
    return { list: next, row: item };
  }
  // a printing read from the card beats a guess from the name
  const prev = list[i];
  const row: ScannedCard = { ...prev, qty: prev.qty + item.qty, at: item.at, how: rank(item.how) > rank(prev.how) ? item.how : prev.how };
  if (row.how === 'printing') delete row.maybe;
  return { list: [row, ...list.slice(0, i), ...list.slice(i + 1)], row };
}

/** Another version for a row, chosen by the user; joins the row that already has it. Null when the row is gone. */
export function swapPrinting(list: readonly ScannedCard[], key: string, card: ScryfallCard): { list: ScannedCard[]; row: ScannedCard } | null {
  const i = list.findIndex((x) => x.key === key);
  if (i < 0) return null;
  const old = list[i];
  const row: ScannedCard = { ...scannedFromCard(card, 'printing', old.at, { finish: scannedFinish(old) === 'nonfoil' ? 'nonfoil' : 'foil' }), key, qty: old.qty };
  const j = list.findIndex((x) => x.key !== key && x.sid === row.sid && scannedFinish(x) === scannedFinish(row));
  if (j < 0) return { list: list.map((x) => (x.key === key ? row : x)), row };
  const joined: ScannedCard = { ...list[j], qty: list[j].qty + row.qty, how: 'printing' };
  delete joined.maybe;
  return { list: list.flatMap((x, k) => (k === i ? [] : [k === j ? joined : x])), row: joined };
}
const rank = (h: ScanHow) => (h === 'printing' ? 2 : h === 'partial' ? 1 : 0);

/** For the address of a scanned card's page: whether to ask for the version, and which row a choice changes. */
export const scanQuery = (row: Pick<ScannedCard, 'key' | 'how'>): string => (row.how === 'printing' ? '' : `?scan=${row.how}&row=${encodeURIComponent(row.key)}`);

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

export function addScanned(card: ScryfallCard, how: ScanHow, seen?: Seen): ScannedCard {
  const { list, row } = upsertScanned(get(), scannedFromCard(card, how, Date.now(), seen));
  set(list);
  return row;
}

/** The user chose the version of a scanned card. Returns the row that has it now. */
export function chooseVersion(key: string, card: ScryfallCard): ScannedCard | null {
  const r = swapPrinting(get(), key, card);
  if (r) set(r.list);
  return r?.row ?? null;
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

// ---------------- from the scanner to the card ----------------

/** The card's data for what the scanner found, and how sure the printing is. */
export async function lookUp(found: Found): Promise<{ card: ScryfallCard; how: ScanHow }> {
  const get = (set: string, cn: string) =>
    getPrinting(set, cn).catch((e) => {
      if (e instanceof NotFoundError) return null;
      throw e;
    });
  // printed after the scanner's table was made: as it is written on the card, if that is a printing of this card
  if (found.printed) {
    const card = await get(found.printed.set, found.printed.cn);
    if (card?.name === found.name) return { card, how: 'printing' };
  }
  const top = found.versions[0]?.printing;
  const card = top && (await get(top.set, top.cn));
  if (card) return { card, how: found.certain ? 'printing' : 'partial' };
  return { card: await getNamed(found.name), how: 'name' };
}
