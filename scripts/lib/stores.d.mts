// Types for scripts/lib/stores.mjs (imported by src/lib/stores.test.ts).
export interface StoreTableRow {
  ckN: number;
  ckF: number;
  cmN: number;
  cmF: number;
  edN: string;
  sufN: string;
  edF: string;
  sufF: string;
}
export function ckSlug(s: string): string;
export function parseBotRates(csv: string): { USD: 1; TWD: number; EUR?: number; JPY?: number };
export function buildStoreTable(p: {
  cards: Iterable<{ id: string; name: string; tcgplayer_id?: number; prices?: { eur?: string | null; eur_foil?: string | null } }>;
  ckRows: Iterable<{ scryfall_id?: string; is_foil?: string | boolean; price_retail?: string; url?: string }>;
}): { rows: Map<number, StoreTableRow>; ckCount: number; cmCount: number; unmatched: number };
export function encodeStoreTable(rows: Map<number, StoreTableRow>): { eds: string[]; sufs: string[]; ov: Record<string, string>; r: number[] };
