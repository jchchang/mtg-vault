/**
 * Recognises the set symbol at the right end of the type line. A small network turns that area into 48 numbers that are
 * alike for the same symbol in the same rarity colour. They are only compared with the symbols of the sets this card was
 * printed in, so the network doesn't need to know a symbol in advance: the data build stores what each one looks like.
 * A second one looks for the stamp that promo cards have in the corner of their art.
 */
import { type Layer, runLayers } from './nn.ts';
import { cardArea, type Picture, type Quad, sampleArea } from './picture.ts';

/** the parts of the card with the symbol and with the stamp of promo cards, in millimetres */
const SYMBOL = [52.4, 46.7, 61.4, 55.7] as const;
const STAMP = [45.5, 35.5, 60.5, 50.5] as const;
const SIZE = 48;

/** What a network says about a part of the card, seen in even light. */
function look(net: Layer[], pic: Picture, card: Quad, area: readonly [number, number, number, number]): Float32Array {
  const d = sampleArea(pic, cardArea(card, ...area), SIZE, SIZE);
  let sum = 0;
  let sq = 0;
  for (const v of d) {
    sum += v;
    sq += v * v;
  }
  const mean = sum / d.length;
  const dev = Math.sqrt(Math.max(0, sq / d.length - mean * mean)) + 6;
  for (let i = 0; i < d.length; i++) d[i] = (d[i] - mean) / dev;
  return runLayers(net, { c: 3, h: SIZE, w: SIZE, d }).d;
}

/** 48 numbers for the symbol of the card at `card` (length 1). */
export function symbolCode(nets: Record<string, Layer[]>, pic: Picture, card: Quad): Float32Array {
  const y = look(nets.sym, pic, card, SYMBOL);
  const len = Math.hypot(...y) || 1;
  return y.map((v) => v / len);
}

/** How likely the art has no stamp, a promo pack's planeswalker mark, or a prerelease date (natural logarithms). */
export function stampSeen(nets: Record<string, Layer[]>, pic: Picture, card: Quad): Float32Array {
  const y = look(nets.stamp, pic, card, STAMP);
  const top = Math.max(...y);
  const all = Math.log(y.reduce((s, v) => s + Math.exp(v - top), 0));
  return y.map((v) => v - top - all);
}

/** −1..1: how alike two symbols are; `stored` as in the card table (8-bit numbers). */
export function symbolMatch(code: Float32Array, stored: Int8Array): number {
  let s = 0;
  let n = 0;
  for (let i = 0; i < code.length; i++) {
    s += code[i] * stored[i];
    n += stored[i] * stored[i];
  }
  return s / Math.sqrt(n || 1);
}
