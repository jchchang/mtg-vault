/**
 * The table of all cards for the scanner (data/scan.bin, made by the daily data build from Scryfall's bulk data): the
 * fingerprint of every different look of a card, the printings that have this look, and what the set symbols look like.
 * With it a scan needs no request to know which card and version it is, and Scryfall's limits don't slow a pile down.
 *
 * scan.bin, little-endian: magic, length of the JSON header (2 × uint32) · header · then, each at its offset:
 *   prints   fingerprints, 48 bytes a look; the looks are sorted by card name
 *   names    the card names, one a line; nameOf: per look, the number of its name (uint16)
 *   count    printings per look (uint8), then for all printings in that order: set, info (uint16 each), numbers (lines)
 *   symbols  48 bytes per set symbol and rarity
 */
import { FP_BYTES, LookTable, type PrintNet } from './fingerprint.ts';

export type Rarity = 'common' | 'uncommon' | 'rare' | 'mythic' | 'special' | 'token';
export type Finishes = ('nonfoil' | 'foil' | 'etched')[];
const RARITIES: Rarity[] = ['common', 'uncommon', 'rare', 'mythic', 'special', 'token'];
const FINISHES = ['nonfoil', 'foil', 'etched'] as const;
/** what is stamped on the picture: the promo packs' planeswalker mark, a prerelease date, maybe a date (not certain) */
export type Stamp = 'mark' | 'date' | 'date?';
const STAMPS: (Stamp | undefined)[] = [undefined, 'mark', 'date', 'date?'];
/** info: bits 0–2 rarity, 3–5 finishes, 6 set line, 7–8 stamp, 9 scarce */
const LINE = 64;
const SCARCE = 512;

export interface Printing {
  set: string;
  /** collector number as Scryfall writes it: "246", "81p", "DST-91" (The List) */
  cn: string;
  rarity: Rarity;
  finishes: Finishes;
  /** has the set code and number at the bottom left (cards since mid-2014) */
  line: boolean;
  /** a stamped version (prerelease, promo pack) of a card that also exists without the stamp */
  stamp?: Stamp;
  /** hardly anyone has it: a printing for collectors, or one that was withdrawn */
  scarce?: boolean;
}

export interface TableInput {
  built: string;
  /** by Scryfall set code; sets with the same icon have the same symbol on their cards */
  sets: Record<string, { icon: string }>;
  looks: { name: string; print: Uint8Array; cards: Printing[] }[];
  symbols: { icon: string; rarity: Rarity; code: Int8Array }[];
}

export const TABLE_MAGIC = 0x3153564d; // "MVS1"
export const SYMBOL_SIZE = 48;

interface Head {
  v: 1;
  built: string;
  looks: number;
  printings: number;
  sets: [code: string, icon: number][];
  symbols: [icon: number, rarity: number][];
  /** [offset after the header, length] in bytes */
  at: Record<'prints' | 'names' | 'nameOf' | 'count' | 'set' | 'info' | 'numbers' | 'symbols', [number, number]>;
}

export function encodeTable(t: TableInput): Uint8Array<ArrayBuffer> {
  const looks = [...t.looks].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
  const names = [...new Set(looks.map((l) => l.name))];
  const nameNo = new Map(names.map((n, i) => [n, i]));
  const codes = Object.keys(t.sets);
  const setNo = new Map(codes.map((c, i) => [c, i]));
  const icons = [...new Set([...Object.values(t.sets).map((s) => s.icon), ...t.symbols.map((s) => s.icon)])];
  const iconNo = new Map(icons.map((c, i) => [c, i]));
  const all = looks.flatMap((l) => l.cards);
  const text = new TextEncoder();
  const u16 = (v: number[]) => new Uint8Array(Uint16Array.from(v).buffer);
  const join = (parts: Uint8Array[]) => {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let o = 0;
    for (const p of parts) {
      out.set(p, o);
      o += p.length;
    }
    return out;
  };
  if (names.length > 65535 || codes.length > 65535 || looks.some((l) => l.cards.length > 255)) throw new Error('scan table: too many names, sets or printings');
  const parts: Record<keyof Head['at'], Uint8Array> = {
    prints: join(looks.map((l) => l.print)),
    nameOf: u16(looks.map((l) => nameNo.get(l.name)!)),
    set: u16(all.map((c) => setNo.get(c.set)!)),
    count: Uint8Array.from(looks, (l) => l.cards.length),
    info: u16(all.map((c) => RARITIES.indexOf(c.rarity) | c.finishes.reduce((n, f) => n | (8 << FINISHES.indexOf(f)), 0) | (c.line ? LINE : 0) | (STAMPS.indexOf(c.stamp) << 7) | (c.scarce ? SCARCE : 0))),
    symbols: join(t.symbols.map((s) => new Uint8Array(s.code.buffer, s.code.byteOffset, SYMBOL_SIZE))),
    names: text.encode(names.join('\n')),
    numbers: text.encode(all.map((c) => c.cn).join('\n')),
  };
  const at = {} as Head['at'];
  let o = 0;
  for (const [k, p] of Object.entries(parts) as [keyof Head['at'], Uint8Array][]) {
    at[k] = [o, p.length];
    o += p.length + (-p.length & 3);
  }
  const head: Head = { v: 1, built: t.built, looks: looks.length, printings: all.length, sets: codes.map((c) => [c, iconNo.get(t.sets[c].icon)!]), symbols: t.symbols.map((s) => [iconNo.get(s.icon)!, RARITIES.indexOf(s.rarity)]), at };
  let json = text.encode(JSON.stringify(head));
  if (json.length & 3) json = join([json, new Uint8Array(-json.length & 3).fill(32)]);
  const out = new Uint8Array(8 + json.length + o);
  new Uint32Array(out.buffer, 0, 2).set([TABLE_MAGIC, json.length]);
  out.set(json, 8);
  for (const [k, p] of Object.entries(parts) as [keyof Head['at'], Uint8Array][]) out.set(p, 8 + json.length + at[k][0]);
  return out;
}

export class CardTable {
  readonly looks: LookTable;
  readonly built: string;
  private names: string[];
  private nameOf: Uint16Array;
  /** where each look's printings start */
  private start: Uint32Array;
  private setOf: Uint16Array;
  private info: Uint16Array;
  private numbers: string[];
  private sets: Head['sets'];
  private iconOf: Map<string, number>;
  private symbols = new Map<string, Int8Array>();
  private first: Map<string, number> | null = null;

  /** Throws when the file is damaged or something else (a 404 page). */
  constructor(net: PrintNet, file: ArrayBuffer) {
    const [magic, len] = file.byteLength >= 8 ? new Uint32Array(file, 0, 2) : [0, 0];
    if (magic !== TABLE_MAGIC || 8 + len > file.byteLength) throw new Error('scan.bin is damaged');
    const head = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 8, len))) as Head;
    const bytes = (k: keyof Head['at']) => {
      const [o, n] = head.at[k];
      if (8 + len + o + n > file.byteLength) throw new Error('scan.bin is damaged');
      return new Uint8Array(file, 8 + len + o, n);
    };
    const u16 = (b: Uint8Array) => new Uint16Array(b.buffer as ArrayBuffer, b.byteOffset, b.length / 2);
    const lines = (b: Uint8Array) => new TextDecoder().decode(b).split('\n');
    this.built = head.built;
    this.names = lines(bytes('names'));
    this.nameOf = u16(bytes('nameOf'));
    this.setOf = u16(bytes('set'));
    this.info = u16(bytes('info'));
    this.numbers = lines(bytes('numbers'));
    this.sets = head.sets;
    this.iconOf = new Map(head.sets);
    const count = bytes('count');
    this.start = new Uint32Array(head.looks + 1);
    for (let i = 0; i < head.looks; i++) this.start[i + 1] = this.start[i] + count[i];
    const codes = bytes('symbols');
    head.symbols.forEach(([icon, r], i) => this.symbols.set(`${icon}:${RARITIES[r]}`, new Int8Array(codes.buffer as ArrayBuffer, codes.byteOffset + i * SYMBOL_SIZE, SYMBOL_SIZE)));
    if (this.nameOf.length !== head.looks || this.start[head.looks] !== head.printings || this.numbers.length !== head.printings) throw new Error('scan.bin is damaged');
    this.looks = new LookTable(net, bytes('prints').subarray(0, head.looks * FP_BYTES));
  }

  name(look: number): string {
    return this.names[this.nameOf[look]];
  }

  printings(look: number): Printing[] {
    const out: Printing[] = [];
    for (let i = this.start[look]; i < this.start[look + 1]; i++) {
      const b = this.info[i];
      out.push({
        set: this.sets[this.setOf[i]][0],
        cn: this.numbers[i],
        rarity: RARITIES[b & 7],
        finishes: FINISHES.filter((_, k) => b & (8 << k)),
        line: !!(b & LINE),
        stamp: STAMPS[(b >> 7) & 3],
        scarce: !!(b & SCARCE),
      });
    }
    return out;
  }

  /** All looks of the card this look belongs to. */
  sameName(look: number): number[] {
    const n = this.nameOf[look];
    let a = look;
    let b = look;
    while (a > 0 && this.nameOf[a - 1] === n) a--;
    while (b + 1 < this.nameOf.length && this.nameOf[b + 1] === n) b++;
    return Array.from({ length: b - a + 1 }, (_, i) => a + i);
  }

  looksOf(name: string): number[] {
    if (!this.first) {
      this.first = new Map();
      for (let i = this.nameOf.length - 1; i >= 0; i--) this.first.set(this.names[this.nameOf[i]], i);
    }
    const l = this.first.get(name);
    return l === undefined ? [] : this.sameName(l);
  }

  hasSet(set: string): boolean {
    return this.iconOf.has(set);
  }

  /** What this set's symbol looks like on a card of this rarity (see symbol.ts), or null when that isn't known. */
  symbol(set: string, rarity: Rarity): Int8Array | null {
    return this.symbols.get(`${this.iconOf.get(set)}:${rarity}`) ?? null;
  }
}
