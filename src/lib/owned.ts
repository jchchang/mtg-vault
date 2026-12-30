/**
 * "Do I already have this card?" — where every card (by oracle id) and printing (by Scryfall id) sits in the user's
 * binders, decks and lists. Like ManaBox, binders count as owned; decks and lists are shown separately.
 */
import { nameKey } from './normalize';
import type { CardList, Entry, ListType } from './types';

export interface Place {
  list: CardList;
  qty: number;
}

export interface OwnedInfo {
  /** copies in binders */
  owned: number;
  /** copies in all binders, decks and lists */
  total: number;
  /** every binder / deck / list holding the card (binders first, then decks, then lists) */
  places: Place[];
  /** copies of each printing (Scryfall id), everywhere */
  bySid: Map<string, number>;
  /** copies of each printing in binders */
  ownedBySid: Map<string, number>;
}

export interface OwnedIndex {
  byOracle: Map<string, OwnedInfo>;
  /** card name (full and front face) → oracle id, for name suggestions */
  byName: Map<string, string>;
}

const TYPE_ORDER: Record<ListType, number> = { binder: 0, deck: 1, list: 2 };

let cache: { entries: Entry[]; lists: CardList[]; index: OwnedIndex } | null = null;

export function ownedIndex(entries: Entry[], lists: CardList[]): OwnedIndex {
  if (cache && cache.entries === entries && cache.lists === lists) return cache.index;
  const listById = new Map(lists.map((l) => [l.id, l]));
  type Acc = { owned: number; total: number; perList: Map<string, number>; bySid: Map<string, number>; ownedBySid: Map<string, number> };
  const acc = new Map<string, Acc>();
  const byName = new Map<string, string>();
  const bump = (m: Map<string, number>, k: string, n: number) => m.set(k, (m.get(k) ?? 0) + n);
  for (const e of entries) {
    const list = listById.get(e.l);
    if (!list || !e.oid) continue;
    let a = acc.get(e.oid);
    if (!a) {
      a = { owned: 0, total: 0, perList: new Map(), bySid: new Map(), ownedBySid: new Map() };
      acc.set(e.oid, a);
    }
    a.total += e.qty;
    bump(a.perList, e.l, e.qty);
    bump(a.bySid, e.sid, e.qty);
    if (list.type === 'binder') {
      a.owned += e.qty;
      bump(a.ownedBySid, e.sid, e.qty);
    }
    byName.set(nameKey(e.name), e.oid);
    const front = e.name.split(' // ')[0];
    if (front !== e.name) byName.set(nameKey(front), e.oid);
  }
  const byOracle = new Map<string, OwnedInfo>();
  for (const [oid, a] of acc) {
    const places = [...a.perList]
      .map(([l, qty]) => ({ list: listById.get(l)!, qty }))
      .sort((x, y) => TYPE_ORDER[x.list.type] - TYPE_ORDER[y.list.type] || y.qty - x.qty || x.list.name.localeCompare(y.list.name));
    byOracle.set(oid, { owned: a.owned, total: a.total, places, bySid: a.bySid, ownedBySid: a.ownedBySid });
  }
  const index = { byOracle, byName };
  cache = { entries, lists, index };
  return index;
}

export function infoForName(index: OwnedIndex, name: string): OwnedInfo | null {
  const oid = index.byName.get(nameKey(name)) ?? index.byName.get(nameKey(name.split(' // ')[0]));
  return oid ? (index.byOracle.get(oid) ?? null) : null;
}

/** "2 binders · 1 deck · 1 list" */
export function placesSummary(info: OwnedInfo): string {
  const n: Record<ListType, number> = { binder: 0, deck: 0, list: 0 };
  for (const p of info.places) n[p.list.type]++;
  const part = (k: ListType, one: string) => (n[k] ? `${n[k]} ${one}${n[k] === 1 ? '' : 's'}` : '');
  return [part('binder', 'binder'), part('deck', 'deck'), part('list', 'list')].filter(Boolean).join(' · ');
}

/** Short badge text for search results: "Own 3", or where it is when not owned ("In 1 deck"). */
export function badgeText(info: OwnedInfo | null | undefined): string | null {
  if (!info || !info.total) return null;
  if (info.owned) return `Own ${info.owned}`;
  return `In ${placesSummary(info)}`;
}
