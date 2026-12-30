import type { Printing, Rarity } from '../../src/lib/vision/table';

/** the fields of a Scryfall card that the scanner's table needs */
export interface BulkCard {
  id: string;
  name: string;
  set: string;
  set_type: string;
  collector_number: string;
  released_at: string;
  layout: string;
  lang: string;
  rarity: string;
  frame: string;
  border_color: string;
  frame_effects?: string[];
  full_art?: boolean;
  oversized?: boolean;
  /** a variant of another printing (†): a misprint, another text */
  variation?: boolean;
  games: string[];
  finishes?: string[];
  promo_types?: string[];
  image_status: string;
  illustration_id?: string;
  image_uris?: { thumb: string };
  card_faces?: { illustration_id?: string; image_uris?: { thumb: string } }[];
}

export interface Look {
  key: string;
  name: string;
  /** the printing whose picture stands for this look */
  id: string;
  back: boolean;
  thumb: string;
  /** the picture is a good scan */
  good: boolean;
  cards: Printing[];
}

export function scanLooks(cards: Iterable<BulkCard>): Look[];
export function lookHash(look: Look): string;

/** by Scryfall set code */
export type Sets = Record<string, { icon: string }>;
export function symbolCards(cards: Iterable<BulkCard>, sets: Sets): { key: string; icon: string; rarity: Rarity; cards: { id: string; picture: string; special: number }[] }[];

export interface ScanRefs {
  nets: string;
  prints: Map<string, { good: boolean; print: Uint8Array }>;
  symbols: Map<string, { n: number; code: Int8Array }>;
}
export function readScanRefs(file: Uint8Array | ArrayBuffer): ScanRefs;

export function buildScanTable(o: {
  cards: BulkCard[];
  sets: Sets;
  refs: ScanRefs | null;
  nets: string;
  compute: (kind: 'print' | 'symbol', urls: string[]) => Promise<(Uint8Array | Float32Array | null)[]>;
  built?: string;
}): Promise<{ table: Uint8Array; refs: Uint8Array; stats: { looks: number; printings: number; symbols: number; fetched: number; failed: number } }>;
