import type { TreatmentFile } from '../../src/lib/treatments';

export function buildTreatments(
  cards: Iterable<{ tcgplayer_id?: number; tcgplayer_etched_id?: number; finishes?: string[]; promo_types?: string[] }>,
): TreatmentFile;
export function buildThumbs(cards: Iterable<{ id: string; name: string; layout?: string; set_type?: string }>): ArrayBuffer;
