import type { Entry } from './types';

export const COLOR_KEYS = ['W', 'U', 'R', 'B', 'G', 'C'] as const; // CVD-validated order (see README)
export type ColorKey = (typeof COLOR_KEYS)[number];
export const COLOR_NAMES: Record<ColorKey, string> = { W: 'White', U: 'Blue', B: 'Black', R: 'Red', G: 'Green', C: 'Colorless' };

const TYPE_ORDER = ['Creature', 'Planeswalker', 'Battle', 'Instant', 'Sorcery', 'Artifact', 'Enchantment', 'Land'] as const;

export function primaryType(typeLine: string): string {
  const front = typeLine.split(' // ')[0];
  for (const t of TYPE_ORDER) if (new RegExp(`\\b${t}\\b`).test(front)) return t;
  return 'Other';
}

export const isLandEntry = (e: Entry) => /\bLand\b/.test(e.c.type.split(' // ')[0]);

export interface DeckStats {
  cards: number;
  lands: number;
  nonlands: number;
  avgMv: number;
  curve: { mv: string; count: number }[];
  pips: Record<ColorKey, number>;
  types: { type: string; count: number }[];
}

export function deckStats(entries: Entry[]): DeckStats {
  const deck = entries.filter((e) => e.board === 'main' || e.board === 'commander');
  const curve = new Map<number, number>();
  const pips: Record<ColorKey, number> = { W: 0, U: 0, B: 0, R: 0, G: 0, C: 0 };
  const types = new Map<string, number>();
  let lands = 0;
  let nonlands = 0;
  let mvSum = 0;
  for (const e of deck) {
    const t = primaryType(e.c.type);
    types.set(t, (types.get(t) ?? 0) + e.qty);
    if (isLandEntry(e)) {
      lands += e.qty;
      continue;
    }
    nonlands += e.qty;
    const mv = Math.min(7, Math.floor(e.c.cmc ?? 0));
    curve.set(mv, (curve.get(mv) ?? 0) + e.qty);
    mvSum += (e.c.cmc ?? 0) * e.qty;
    const symbols = (e.c.mana ?? '').split(' // ')[0].match(/\{[^}]+\}/g) ?? [];
    for (const s of symbols) {
      const inner = s.slice(1, -1).toUpperCase();
      let counted = false;
      for (const k of ['W', 'U', 'B', 'R', 'G'] as const) {
        if (inner.split('/').includes(k)) {
          pips[k] += e.qty;
          counted = true;
        }
      }
      if (!counted && inner === 'C') pips.C += e.qty;
    }
  }
  return {
    cards: deck.reduce((s, e) => s + e.qty, 0),
    lands,
    nonlands,
    avgMv: nonlands ? mvSum / nonlands : 0,
    curve: [0, 1, 2, 3, 4, 5, 6, 7].map((mv) => ({ mv: mv === 7 ? '7+' : String(mv), count: curve.get(mv) ?? 0 })),
    pips,
    types: [...types.entries()].map(([type, count]) => ({ type, count })).sort((a, b) => b.count - a.count),
  };
}

/** Fisher–Yates shuffle (crypto-random when available). */
export function shuffle<T>(arr: T[]): T[] {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    let r: number;
    if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
      const buf = new Uint32Array(1);
      crypto.getRandomValues(buf);
      r = buf[0] % (i + 1);
    } else r = Math.floor(Math.random() * (i + 1));
    [a[i], a[r]] = [a[r], a[i]];
  }
  return a;
}
