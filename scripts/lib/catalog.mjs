/**
 * Pure helpers for the card tables built by scripts/build-data.mjs from Scryfall's bulk files. Kept free of I/O so they
 * can be unit tested against the app's own readers (src/lib/treatments.test.ts).
 */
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
