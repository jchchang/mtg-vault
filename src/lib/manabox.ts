import { parseCsvObjects, toCsv } from './csv';
import {
  normalizeCondition,
  normalizeFinish,
  normalizeLang,
  parseBool,
  parsePrice,
  toManaBoxFinish,
  toManaBoxLang,
} from './normalize';
import type { Board, CardList, Condition, Entry, Finish, ListType } from './types';

/** Exact header of a ManaBox binder/list CSV export (2026). */
export const MANABOX_LIST_HEADERS = [
  'Name',
  'Set code',
  'Set name',
  'Collector number',
  'Foil',
  'Rarity',
  'Quantity',
  'ManaBox ID',
  'Scryfall ID',
  'Purchase price',
  'Misprint',
  'Altered',
  'Signed',
  'Condition',
  'Language',
  'Proxy',
  'Purchase price currency',
  'Added',
];
/** Whole-collection export prepends the binder columns. */
export const MANABOX_COLLECTION_HEADERS = ['Binder Name', 'Binder Type', ...MANABOX_LIST_HEADERS];

export interface ImportRow {
  line: number;
  binderName?: string;
  binderType?: ListType;
  name?: string;
  setCode?: string;
  setName?: string;
  cn?: string;
  scryfallId?: string;
  qty: number;
  finish: Finish;
  cond: Condition;
  lang: string;
  price: number | null;
  cur: string | null;
  misprint: boolean;
  altered: boolean;
  signed: boolean;
  proxy: boolean;
  board?: Board;
  addedAt?: number;
}

const ALIASES: Record<string, string[]> = {
  binderName: ['binder name', 'binder', 'folder name', 'folder', 'list name', 'collection name'],
  binderType: ['binder type', 'folder type', 'list type'],
  name: ['name', 'card name', 'card', 'cardname', 'card_name', 'english name'],
  qty: ['quantity', 'count', 'qty', 'amount', 'total quantity', 'have', 'copies', 'quantity owned'],
  setCode: ['set code', 'edition code', 'set_code', 'expansion code', 'setcode', 'set'],
  setName: ['set name', 'edition name', 'expansion', 'expansion name', 'edition', 'set_name'],
  cn: ['collector number', 'card number', 'collector #', 'card #', 'collector_number', 'number', 'collectornumber', 'cn'],
  finish: ['foil', 'finish', 'printing', 'is foil', 'foil/etched', 'treatment'],
  cond: ['condition', 'cond', 'card condition'],
  lang: ['language', 'lang', 'card language'],
  scryfallId: ['scryfall id', 'scryfall_id', 'scryfallid', 'scryfall uuid', 'scryfall card id'],
  price: ['purchase price', 'purchase_price', 'acquire price', 'my price', 'price paid', 'cost', 'purchaseprice'],
  cur: ['purchase price currency', 'purchase currency', 'currency'],
  misprint: ['misprint'],
  altered: ['altered', 'altered art'],
  signed: ['signed'],
  proxy: ['proxy'],
  board: ['board', 'section', 'category', 'zone'],
  added: ['added', 'date added', 'added date', 'created'],
};

function headerMap(headers: string[]): Record<string, string> {
  const lower = new Map(headers.map((h) => [h.trim().toLowerCase(), h]));
  const map: Record<string, string> = {};
  for (const [key, aliases] of Object.entries(ALIASES)) {
    for (const a of aliases) {
      const h = lower.get(a);
      if (h !== undefined && !Object.values(map).includes(h)) {
        map[key] = h;
        break;
      }
    }
  }
  return map;
}

function toBinderType(v: string | undefined): ListType | undefined {
  if (!v) return undefined;
  const s = v.toLowerCase();
  if (s.startsWith('deck')) return 'deck';
  if (s.startsWith('list') || s.startsWith('wish')) return 'list';
  if (s.startsWith('binder') || s.startsWith('collection')) return 'binder';
  return undefined;
}

function toBoard(v: string | undefined): Board | undefined {
  if (!v) return undefined;
  const s = v.toLowerCase();
  if (s.startsWith('command')) return 'commander';
  if (s.startsWith('side')) return 'side';
  if (s.startsWith('maybe') || s.startsWith('consider')) return 'maybe';
  if (s.startsWith('main') || s === 'deck') return 'main';
  return undefined;
}

export interface CsvParseResult {
  rows: ImportRow[];
  errors: { line: number; reason: string }[];
  isManaBox: boolean;
  hasBinders: boolean;
  headers: string[];
}

/** Parses ManaBox CSV exports (list or whole collection) and most other collection CSVs. */
export function parseCollectionCsv(text: string): CsvParseResult {
  const { headers, rows } = parseCsvObjects(text);
  const map = headerMap(headers);
  const isManaBox = headers.includes('ManaBox ID') || (headers.includes('Scryfall ID') && headers.includes('Set code'));
  const out: CsvParseResult = { rows: [], errors: [], isManaBox, hasBinders: !!map.binderName, headers };
  if (!map.name && !map.scryfallId) {
    out.errors.push({ line: 1, reason: 'No "Name" or "Scryfall ID" column found — is this a card CSV?' });
    return out;
  }
  rows.forEach((r, i) => {
    const line = i + 2;
    const get = (k: string) => (map[k] ? r[map[k]] : undefined);
    const name = get('name')?.trim();
    const scryfallId = get('scryfallId')?.trim().toLowerCase();
    if (!name && !scryfallId) {
      out.errors.push({ line, reason: 'Row has no card name or Scryfall ID' });
      return;
    }
    let setCode = get('setCode')?.trim();
    let setName = get('setName')?.trim();
    // Some exports put a full set name in "Set"/"Edition"; only treat short tokens as codes.
    if (setCode && !/^[A-Za-z0-9]{2,6}$/.test(setCode)) {
      setName = setName || setCode;
      setCode = undefined;
    }
    // Moxfield's "Edition" column holds lower-case set codes ("cmm"), Deckbox's holds names.
    if (!setCode && setName && /^[a-z0-9]{2,6}$/.test(setName)) {
      setCode = setName;
      setName = undefined;
    }
    const qtyRaw = get('qty');
    const qty = qtyRaw ? Number.parseInt(qtyRaw, 10) : 1;
    if (!Number.isFinite(qty) || qty <= 0) {
      out.errors.push({ line, reason: `Invalid quantity "${qtyRaw}"` });
      return;
    }
    const added = get('added');
    const addedAt = added ? Date.parse(added) : Number.NaN;
    out.rows.push({
      line,
      binderName: get('binderName') || undefined,
      binderType: toBinderType(get('binderType')),
      name: name || undefined,
      setCode: setCode ? setCode.toLowerCase() : undefined,
      setName: setName || undefined,
      cn: get('cn')?.trim() || undefined,
      scryfallId: scryfallId && /^[0-9a-f-]{36}$/.test(scryfallId) ? scryfallId : undefined,
      qty,
      finish: normalizeFinish(get('finish')),
      cond: normalizeCondition(get('cond')),
      lang: normalizeLang(get('lang')),
      price: parsePrice(get('price')),
      cur: get('cur')?.trim().toUpperCase() || null,
      misprint: parseBool(get('misprint')),
      altered: parseBool(get('altered')),
      signed: parseBool(get('signed')),
      proxy: parseBool(get('proxy')),
      board: toBoard(get('board')),
      addedAt: Number.isFinite(addedAt) ? addedAt : undefined,
    });
  });
  return out;
}

function entryRow(e: Entry): (string | number)[] {
  return [
    e.name,
    e.set.toUpperCase(),
    e.setName,
    e.cn,
    toManaBoxFinish(e.finish),
    e.c?.rarity ?? '',
    e.qty,
    '',
    e.sid,
    e.price != null ? e.price.toFixed(2) : '',
    e.misprint ? 'true' : 'false',
    e.altered ? 'true' : 'false',
    e.signed ? 'true' : 'false',
    e.cond,
    toManaBoxLang(e.lang),
    e.proxy ? 'true' : 'false',
    e.cur || 'USD',
    new Date(e.addedAt || Date.now()).toISOString(),
  ];
}

const byName = (a: Entry, b: Entry) => a.name.localeCompare(b.name) || a.set.localeCompare(b.set);

/** ManaBox list/binder CSV (re-importable into ManaBox, Moxfield, Archidekt, …). */
export function toManaBoxListCsv(entries: Entry[]): string {
  return toCsv(MANABOX_LIST_HEADERS, [...entries].sort(byName).map(entryRow));
}

/** ManaBox whole-collection CSV with "Binder Name" / "Binder Type" columns. */
export function toManaBoxCollectionCsv(entries: Entry[], lists: CardList[]): string {
  const listById = new Map(lists.map((l) => [l.id, l]));
  const rows = [...entries]
    .filter((e) => listById.has(e.l))
    .sort((a, b) => (listById.get(a.l)!.name.localeCompare(listById.get(b.l)!.name)) || byName(a, b))
    .map((e) => {
      const l = listById.get(e.l)!;
      return [l.name, l.type, ...entryRow(e)];
    });
  return toCsv(MANABOX_COLLECTION_HEADERS, rows);
}
