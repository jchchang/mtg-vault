/**
 * Pictures in the type-ahead lists. A name alone doesn't say where its picture is (Scryfall's image addresses are made
 * from card ids) and asking Scryfall for ten names on every key press would hit its rate limits. So the daily data
 * build makes a table from name to id (data/thumbs.bin, about 0.7 MB); the pictures come straight from Scryfall's image
 * server, which has no such limit.
 *
 * thumbs.bin, little-endian: magic, seed, number of cards n (3 × uint32) · n sorted uint32 name hashes · n 16-byte ids
 * in the same order. The builder (scripts/lib/catalog.mjs) picks a seed that gives every name its own hash.
 * (No runtime imports: the builder loads this file directly in Node.)
 */
export const THUMBS_MAGIC = 0x3154564d; // "MVT1"
export const THUMBS_HEADER = 12;

/** FNV-1a over the name's UTF-16 units */
export function nameHash(name: string, seed: number): number {
  let h = 0x811c9dc5 ^ seed;
  for (let i = 0; i < name.length; i++) h = Math.imul(h ^ name.charCodeAt(i), 0x01000193);
  return h >>> 0;
}

export class ThumbDB {
  private seed: number;
  private hashes: Uint32Array;
  private ids: Uint8Array;

  /** Throws when the file is damaged or something else (a 404 page). */
  constructor(file: ArrayBuffer) {
    const [magic, seed, n] = file.byteLength >= THUMBS_HEADER ? new Uint32Array(file, 0, 3) : [0, 0, 0];
    if (magic !== THUMBS_MAGIC || file.byteLength !== THUMBS_HEADER + n * 20) throw new Error('thumbs.bin is damaged');
    this.seed = seed;
    this.hashes = new Uint32Array(file, THUMBS_HEADER, n);
    this.ids = new Uint8Array(file, THUMBS_HEADER + n * 4, n * 16);
  }

  /** Scryfall id of the card that opening this name shows, or null when the table doesn't have it (yet). */
  id(name: string): string | null {
    // the search list has a few names with one part more than the card ("A // B // A"): try without the last part
    for (let s = name; s; s = s.slice(0, Math.max(0, s.lastIndexOf(' // ')))) {
      const i = this.find(nameHash(s, this.seed));
      if (i >= 0) return this.idAt(i);
    }
    return null;
  }

  private find(h: number): number {
    let lo = 0;
    let hi = this.hashes.length - 1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      const v = this.hashes[mid];
      if (v === h) return mid;
      if (v < h) lo = mid + 1;
      else hi = mid - 1;
    }
    return -1;
  }

  private idAt(i: number): string {
    const hex = Array.from(this.ids.subarray(i * 16, i * 16 + 16), (b) => b.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
}
