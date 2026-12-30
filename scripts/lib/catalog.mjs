/**
 * Pure helpers for the card tables built by scripts/build-data.mjs from Scryfall's bulk files. Kept free of I/O so they
 * can be unit tested against the app's own readers (src/lib/treatments.test.ts, src/lib/thumbs.test.ts).
 */
import { nameHash, THUMBS_HEADER, THUMBS_MAGIC } from '../../src/lib/thumbs.ts';
import { treatmentTag } from '../../src/lib/treatments.ts';

/**
 * treatments.json: the special finish of every printing that has one, by TCGplayer product id (saved cards carry it).
 * @param {Iterable<{tcgplayer_id?: number, tcgplayer_etched_id?: number, finishes?: string[], promo_types?: string[]}>} cards
 */
export function buildTreatments(cards) {
  const byProduct = new Map();
  for (const c of cards) {
    const tag = treatmentTag(c);
    const id = c.finishes?.includes('etched') && !c.finishes.includes('foil') ? (c.tcgplayer_etched_id ?? c.tcgplayer_id) : c.tcgplayer_id;
    if (tag && id) byProduct.set(id, tag);
  }
  const tags = [...new Set(byProduct.values())].sort();
  const r = [];
  let prev = 0;
  for (const id of [...byProduct.keys()].sort((a, b) => a - b)) {
    r.push(id - prev, tags.indexOf(byProduct.get(id)));
    prev = id;
  }
  return { v: 1, updated: new Date().toISOString(), tags, r };
}

/** Which card's picture a shared name gets: a normal card, then a joke card, then a token or the like. */
const rank = (c) => (/token|emblem/.test(c.layout ?? '') || /token|memorabilia/.test(c.set_type ?? '') ? 2 : c.set_type === 'funny' ? 1 : 0);

/**
 * thumbs.bin (format: src/lib/thumbs.ts): the id of the card behind every card name, for the type-ahead pictures.
 * @param {Iterable<{id: string, name: string, layout?: string, set_type?: string}>} cards  Scryfall oracle_cards: one
 *   printing per card, the one Scryfall also opens for the card's name
 */
export function buildThumbs(cards) {
  const byName = new Map();
  for (const c of cards) {
    if (c.layout === 'art_series' || c.layout === 'front_card') continue; // never in the search list
    const other = byName.get(c.name);
    if (!other || rank(c) < rank(other)) byName.set(c.name, c);
  }
  const n = byName.size;
  for (let seed = 0; seed < 1000; seed++) {
    const rows = [...byName.values()].map((c) => [nameHash(c.name, seed), c.id]).sort((a, b) => a[0] - b[0]);
    if (rows.some((r, i) => i > 0 && r[0] === rows[i - 1][0])) continue; // two names with one hash: try another seed
    const file = new ArrayBuffer(THUMBS_HEADER + n * 20);
    new Uint32Array(file, 0, 3).set([THUMBS_MAGIC, seed, n]);
    new Uint32Array(file, THUMBS_HEADER, n).set(rows.map((r) => r[0]));
    const ids = new Uint8Array(file, THUMBS_HEADER + n * 4);
    rows.forEach((r, i) => ids.set(Buffer.from(r[1].replace(/-/g, ''), 'hex'), i * 16));
    return file;
  }
  throw new Error(`No seed gives ${n} card names different hashes`);
}
