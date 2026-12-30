/**
 * Scryfall API client (https://scryfall.com/docs/api). Requests are serialised and spaced to Scryfall's rate limits
 * (100 ms; 500 ms for search / named / random / collection), a 429 pauses all requests for 30 s, server errors are
 * retried, and results are cached in memory + IndexedDB where useful.
 */
import { cached, idbGet, idbSet } from './idb';
import { treatmentTag } from './treatments';
import type { CardSnap, Finish, ScryfallCard } from './types';

const API = 'https://api.scryfall.com';
let chain: Promise<unknown> = Promise.resolve();
let last = 0;

/**
 * Scryfall's hard limits (scryfall.com/docs/api/rate-limits): /cards/search, /cards/named, /cards/random and
 * /cards/collection 2 per second, everything else 10 per second. A 429 blocks the app for 30 seconds, and Scryfall
 * requires clients to back off then rather than retry. The four card-data endpoints share one 2-per-second lane here
 * (scanning a pile of cards with them per endpoint still got 429s).
 */
const SLOW_LANE = /^\/cards\/(search|named|random|collection)(?:[/?]|$)/;
const SLOW_MS = 500;
const FAST_MS = 100;
export const PAUSE_MS = 30_000;
const laneLast = new Map<string, number>();
let pausedUntil = 0;

export class NotFoundError extends Error {}
/** Scryfall asked us to slow down (HTTP 429): nothing is sent for 30 seconds. */
export class RateLimitError extends Error {}

/** Which rate-limit lane a request URL belongs to ('search', 'named', …), or null for the 10-per-second methods. */
export function laneOf(url: string): string | null {
  const path = url.startsWith(API) ? url.slice(API.length) : url;
  return path.match(SLOW_LANE)?.[1] ?? null;
}

function pause(now = Date.now()) {
  pausedUntil = Math.max(pausedUntil, now + PAUSE_MS);
}
function pausedError(): RateLimitError {
  const s = Math.max(1, Math.ceil((pausedUntil - Date.now()) / 1000));
  return new RateLimitError(`Scryfall (the card database) asked us to slow down. Try again in ${s} s.`);
}

function schedule<T>(lane: string | null, fn: () => Promise<T>): Promise<T> {
  const run = chain.then(async () => {
    if (Date.now() < pausedUntil) throw pausedError();
    const now = Date.now();
    const wait = Math.max(last + FAST_MS - now, lane ? (laneLast.get('slow') ?? 0) + SLOW_MS - now : 0);
    if (wait > 0) await new Promise((r) => setTimeout(r, wait));
    last = Date.now();
    if (lane) laneLast.set('slow', last);
    return fn();
  });
  chain = run.catch(() => undefined);
  return run;
}

export async function sf<T = any>(pathOrUrl: string, init?: RequestInit, attempt = 0): Promise<T> {
  const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${API}${pathOrUrl}`;
  let res: Response;
  try {
    res = await schedule(laneOf(url), () =>
      fetch(url, { ...init, headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...(init?.headers || {}) } }),
    );
  } catch (e) {
    if (e instanceof RateLimitError) throw e;
    // Scryfall's 429 answer has no CORS headers, so the browser only reports a failed fetch. While online, treat it
    // as a 429 (back off 30 s) instead of retrying into a longer block.
    if (url.startsWith(API) && (typeof navigator === 'undefined' || navigator.onLine !== false)) {
      pause();
      throw pausedError();
    }
    throw e;
  }
  if (res.status === 404) {
    const body = await res.json().catch(() => ({}));
    throw new NotFoundError(body?.details || 'Not found');
  }
  if (res.status === 429) {
    pause();
    throw pausedError();
  }
  if (res.status >= 500 && attempt < 3) {
    await new Promise((r) => setTimeout(r, 600 * 2 ** attempt));
    return sf<T>(pathOrUrl, init, attempt + 1);
  }
  if (!res.ok) {
    const body = await res.json().catch(() => ({}));
    throw new Error(body?.details || `Scryfall error ${res.status}`);
  }
  return res.json() as Promise<T>;
}

// ---------- names / autocomplete ----------

export function getCardNames(): Promise<string[]> {
  return cached('sf:card-names', 3 * 86400e3, async () => (await sf<{ data: string[] }>('/catalog/card-names')).data);
}

export async function autocomplete(q: string): Promise<string[]> {
  if (q.trim().length < 2) return [];
  return (await sf<{ data: string[] }>(`/cards/autocomplete?q=${encodeURIComponent(q)}`)).data;
}

// ---------- cards ----------

const mem = new Map<string, ScryfallCard>();
const CARD_TTL = 86400e3;

function remember(c: ScryfallCard) {
  mem.set(c.id, c);
  void idbSet(`sf:card:${c.id}`, c);
}

export async function getCard(id: string): Promise<ScryfallCard> {
  const m = mem.get(id);
  if (m) return m;
  const hit = await idbGet<ScryfallCard>(`sf:card:${id}`);
  if (hit && Date.now() - hit.t < CARD_TTL) {
    mem.set(id, hit.v);
    return hit.v;
  }
  try {
    const c = await sf<ScryfallCard>(`/cards/${id}`);
    remember(c);
    return c;
  } catch (e) {
    if (hit) return hit.v;
    throw e;
  }
}

/** by "set/number": the scanner asks early and again once it is sure */
const printingCache = new Map<string, Promise<ScryfallCard>>();

/** One printing by set code and collector number (not in the slow lane of searches and names). */
export function getPrinting(set: string, cn: string): Promise<ScryfallCard> {
  const key = `${set}/${cn}`;
  let hit = printingCache.get(key);
  if (!hit) {
    hit = sf<ScryfallCard>(`/cards/${encodeURIComponent(set)}/${encodeURIComponent(cn)}`).then((c) => {
      remember(c);
      return c;
    });
    printingCache.set(key, hit);
    hit.catch(() => printingCache.delete(key));
  }
  return hit;
}

/** name lookups are rate-limited (2 per second): the same name is looked up once per session */
const namedCache = new Map<string, Promise<ScryfallCard>>();

export function getNamed(name: string, opts: { fuzzy?: boolean; set?: string } = {}): Promise<ScryfallCard> {
  const p = new URLSearchParams({ [opts.fuzzy ? 'fuzzy' : 'exact']: name });
  if (opts.set) p.set('set', opts.set);
  const key = p.toString();
  let hit = namedCache.get(key);
  if (!hit) {
    hit = sf<ScryfallCard>(`/cards/named?${p}`).then((c) => {
      remember(c);
      return c;
    });
    namedCache.set(key, hit);
    hit.catch(() => namedCache.delete(key));
  }
  return hit;
}

export type Identifier =
  | { id: string }
  | { name: string; set?: string }
  | { set: string; collector_number: string }
  | { oracle_id: string };

/** POST /cards/collection in chunks of 75. Returns cards in request order (null = not found). */
export async function getCollection(ids: Identifier[], onProgress?: (done: number) => void): Promise<(ScryfallCard | null)[]> {
  const out: (ScryfallCard | null)[] = new Array(ids.length).fill(null);
  const pending: number[] = [];
  ids.forEach((id, i) => {
    if ('id' in id && mem.has(id.id)) out[i] = mem.get(id.id)!;
    else pending.push(i);
  });
  for (let k = 0; k < pending.length; k += 75) {
    const chunk = pending.slice(k, k + 75);
    const res = await sf<{ data: ScryfallCard[]; not_found: Identifier[] }>('/cards/collection', {
      method: 'POST',
      body: JSON.stringify({ identifiers: chunk.map((i) => ids[i]) }),
    });
    // Match returned cards back to identifiers by content (robust to ordering/normalisation).
    const claimed = new Set<number>();
    for (const i of chunk) {
      const idf = ids[i];
      const di = res.data.findIndex((c, j) => !claimed.has(j) && matchesIdentifier(c, idf));
      if (di >= 0) {
        claimed.add(di);
        out[i] = res.data[di];
        remember(res.data[di]);
      }
    }
    onProgress?.(Math.min(pending.length, k + 75));
  }
  return out;
}

const nk = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[’‘]/g, "'")
    .trim();

export function matchesIdentifier(c: ScryfallCard, idf: Identifier): boolean {
  if ('id' in idf) return c.id === idf.id;
  if ('oracle_id' in idf) return c.oracle_id === idf.oracle_id;
  if ('collector_number' in idf) return c.set === idf.set.toLowerCase() && c.collector_number.toLowerCase() === idf.collector_number.toLowerCase();
  const names = [c.name, ...(c.card_faces ?? []).map((f) => f.name)].map(nk);
  const want = nk(idf.name);
  const nameOk = names.includes(want) || names.includes(want.split(' // ')[0]);
  return nameOk && (!idf.set || c.set === idf.set.toLowerCase());
}

/** Every paper printing of a card (newest first), English, including variants/promos. */
export async function getPrints(card: Pick<ScryfallCard, 'oracle_id' | 'name'>, maxPages = 4): Promise<ScryfallCard[]> {
  const q = card.oracle_id ? `oracleid:${card.oracle_id}` : `!"${card.name}"`;
  const key = `sf:prints:${card.oracle_id || card.name}`;
  return cached(key, 12 * 3600e3, async () => {
    let url: string | null = `/cards/search?order=released&dir=desc&unique=prints&include_extras=true&include_variations=true&q=${encodeURIComponent(`${q} game:paper`)}`;
    const all: ScryfallCard[] = [];
    let pages = 0;
    while (url && pages < maxPages) {
      const page: { data: ScryfallCard[]; has_more: boolean; next_page?: string } = await sf(url);
      all.push(...page.data);
      url = page.has_more ? (page.next_page ?? null) : null;
      pages++;
    }
    all.forEach((c) => mem.set(c.id, c));
    // looked up by name (the scanner): file them under the card's id too, where its card page looks (no second search)
    const oid = all[0]?.oracle_id;
    if (!card.oracle_id && oid && all.every((c) => c.oracle_id === oid)) void idbSet(`sf:prints:${oid}`, all);
    return all;
  });
}

export async function searchCards(query: string, page = 1): Promise<{ cards: ScryfallCard[]; total: number; hasMore: boolean }> {
  try {
    const res = await sf<{ data: ScryfallCard[]; total_cards: number; has_more: boolean }>(
      `/cards/search?order=name&unique=cards&page=${page}&q=${encodeURIComponent(query)}`,
    );
    res.data.forEach((c) => mem.set(c.id, c));
    return { cards: res.data, total: res.total_cards, hasMore: res.has_more };
  } catch (e) {
    if (e instanceof NotFoundError) return { cards: [], total: 0, hasMore: false };
    throw e;
  }
}

export interface Ruling {
  published_at: string;
  comment: string;
  source: string;
}
export async function getRulings(card: ScryfallCard): Promise<Ruling[]> {
  if (!card.rulings_uri) return [];
  return cached(`sf:rulings:${card.oracle_id || card.id}`, 7 * 86400e3, async () => (await sf<{ data: Ruling[] }>(card.rulings_uri!)).data);
}

// ---------- sets & symbols ----------

export interface SetInfo {
  code: string;
  name: string;
  icon: string;
  released: string;
  type: string;
}

let setsPromise: Promise<Map<string, SetInfo>> | null = null;
export function getSets(): Promise<Map<string, SetInfo>> {
  if (!setsPromise) {
    setsPromise = cached('sf:sets', 7 * 86400e3, async () => {
      const res = await sf<{ data: any[] }>('/sets');
      return res.data.map((s) => ({ code: s.code, name: s.name, icon: s.icon_svg_uri, released: s.released_at, type: s.set_type }) as SetInfo);
    }).then((arr) => new Map(arr.map((s) => [s.code, s])));
    setsPromise.catch(() => {
      setsPromise = null;
    });
  }
  return setsPromise;
}

let symPromise: Promise<Map<string, string>> | null = null;
export function getSymbols(): Promise<Map<string, string>> {
  if (!symPromise) {
    symPromise = cached('sf:symbology', 30 * 86400e3, async () => {
      const res = await sf<{ data: { symbol: string; svg_uri: string }[] }>('/symbology');
      return res.data.map((s) => [s.symbol, s.svg_uri] as [string, string]);
    }).then((arr) => new Map(arr));
    symPromise.catch(() => {
      symPromise = null;
    });
  }
  return symPromise;
}

// ---------- helpers ----------

const num = (v: string | null | undefined) => {
  if (v == null) return null;
  const n = Number.parseFloat(v);
  return Number.isFinite(n) ? n : null;
};

export function cardImage(card: ScryfallCard, size: 'small' | 'normal' | 'large' | 'art_crop' | 'png' = 'normal', face = 0): string | null {
  if (card.image_uris?.[size]) return face === 0 ? card.image_uris[size] : null;
  return card.card_faces?.[face]?.image_uris?.[size] ?? card.card_faces?.[0]?.image_uris?.[size] ?? null;
}

export function hasBackFace(card: ScryfallCard): boolean {
  return !card.image_uris && !!card.card_faces?.[1]?.image_uris;
}

/** Scryfall image CDN URL from an id (works without fetching the card). */
export function imageFromId(id: string, size: 'small' | 'normal' | 'large' | 'art_crop' = 'normal', back = false): string {
  const ext = 'jpg';
  return `https://cards.scryfall.io/${size}/${back ? 'back' : 'front'}/${id[0]}/${id[1]}/${id}.${ext}`;
}

export function manaCostOf(card: ScryfallCard): string {
  if (card.mana_cost) return card.mana_cost;
  return (card.card_faces ?? [])
    .map((f) => f.mana_cost ?? '')
    .filter(Boolean)
    .join(' // ');
}

export function snapFromCard(card: ScryfallCard): CardSnap {
  const p = card.prices ?? {};
  const front = card.card_faces?.[0];
  return {
    type: card.type_line ?? front?.type_line ?? '',
    mana: manaCostOf(card),
    cmc: card.cmc ?? 0,
    colors: card.colors ?? front?.colors ?? [],
    ci: card.color_identity ?? [],
    rarity: card.rarity,
    tcg: card.tcgplayer_id ?? null,
    tcgE: card.tcgplayer_etched_id ?? null,
    usd: num(p.usd),
    usdF: num(p.usd_foil),
    usdE: num(p.usd_etched),
    eur: num(p.eur),
    eurF: num(p.eur_foil),
    img: cardImage(card, 'normal'),
    art: cardImage(card, 'art_crop'),
    dfc: hasBackFace(card),
    gc: !!card.game_changer,
    gcc: card.game_changer_category ?? null,
    legal: card.legalities?.commander ?? null,
    layout: card.layout,
    pt: card.power != null ? `${card.power}/${card.toughness}` : front?.power != null ? `${front.power}/${front.toughness}` : null,
    ft: treatmentTag(card),
  };
}

export function finishesOf(card: ScryfallCard): Finish[] {
  const f = (card.finishes ?? ['nonfoil']).filter((x): x is Finish => ['nonfoil', 'foil', 'etched'].includes(x));
  return f.length ? f : ['nonfoil'];
}

/** The finish to add or price when none was chosen: Normal if the printing has it, else what it does come in. */
export function defaultFinish(card: ScryfallCard): Finish {
  const f = finishesOf(card);
  return f.includes('nonfoil') ? 'nonfoil' : f[0];
}
