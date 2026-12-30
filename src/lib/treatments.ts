/**
 * Special finishes. Scryfall lists a card's finishes as nonfoil / foil / etched and tags the kind of foil in
 * promo_types ("surgefoil", "textured"…). The names here head the price columns and fill the chips and badges, so a card
 * that only exists in surge foil says "Surge Foil", not "Foil".
 * (No runtime imports: scripts/lib/catalog.mjs loads this file directly in Node for the daily data build.)
 */
import type { CardSnap, Finish, ScryfallCard } from './types';

export const PLAIN: Record<Finish, string> = { nonfoil: 'Normal', foil: 'Foil', etched: 'Etched' };

/** foil types whose tag doesn't end in "foil" or can't be split into words; the others are named by the rule below */
const FOILS: Record<string, string> = {
  oilslick: 'Oil Slick Raised Foil', // these are tagged raisedfoil too
  doublerainbow: 'Double Rainbow Foil',
  stepandcompleat: 'Step-and-Compleat Foil',
  textured: 'Textured Foil',
  gilded: 'Gilded Foil',
  neonink: 'Neon Ink Foil',
  silverscroll: 'Silver Scroll Foil',
  gleaminggold: 'Gleaming Gold Foil',
  embossed: 'Embossed Foil',
  invisibleink: 'Invisible Ink',
  firstplacefoil: 'First-Place Foil',
  chocobotrackfoil: 'Chocobo Track Foil',
};
/** special but not a kind of foil: named when the card has no foil type, and also on cards without any foil */
const OTHERS: Record<string, string> = { metal: 'Metal', glossy: 'Glossy', serialized: 'Serialized' };

const labelOf = (tag: string): string =>
  FOILS[tag] ?? OTHERS[tag] ?? `${tag.charAt(0).toUpperCase()}${tag.slice(1).replace(/foil$/, '')} Foil`;

type Printing = Pick<ScryfallCard, 'finishes' | 'promo_types'>;

/** The tag of a printing's special finish ("surgefoil"), or null when its finishes are plain. */
export function treatmentTag(card: Printing): string | null {
  const tags = card.promo_types ?? [];
  const other = tags.find((t) => t in OTHERS) ?? null;
  // a normal-only reprint can keep the tag of the foil it was reprinted from
  if (!card.finishes?.some((f) => f !== 'nonfoil')) return other;
  return tags.find((t) => t in FOILS) ?? tags.find((t) => t.endsWith('foil')) ?? other;
}

function nameOf(finish: Finish, tag: string | null | undefined): string {
  return tag && (finish !== 'nonfoil' || tag in OTHERS) ? labelOf(tag) : PLAIN[finish];
}

/** What one finish of a printing is called: Normal, Foil, Etched, or its special finish ("Surge Foil"). */
export function finishLabel(card: Printing, finish: Finish): string {
  // the tag describes the foil version; an etched version next to it is plain etched
  return nameOf(finish, finish === 'etched' && card.finishes?.includes('foil') ? null : treatmentTag(card));
}

/** The same for a saved card. Cards saved before they carried their treatment are looked up by TCGplayer product. */
export function savedFinishLabel(finish: Finish, c: Pick<CardSnap, 'tcg' | 'tcgE' | 'ft'>, db: TreatmentDB | null): string {
  return nameOf(finish, c.ft !== undefined ? c.ft : db?.get(finish === 'etched' ? (c.tcgE ?? c.tcg) : c.tcg));
}

/** data/treatments.json: [difference to the previous TCGplayer product id, index into tags, …] */
export interface TreatmentFile {
  v: number;
  updated: string;
  tags: string[];
  r: number[];
}

export class TreatmentDB {
  private tags = new Map<number, string>();
  constructor(f: TreatmentFile) {
    let id = 0;
    for (let i = 0; i + 1 < f.r.length; i += 2) {
      id += f.r[i];
      this.tags.set(id, f.tags[f.r[i + 1]]);
    }
  }
  get(tcgProductId: number | null | undefined): string | null {
    return (tcgProductId && this.tags.get(tcgProductId)) || null;
  }
}
