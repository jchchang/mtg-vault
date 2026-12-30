/**
 * Reads the two short lines at the bottom left of cards printed since mid-2014:
 *
 *   081/337 R        or since 2023        U 0146
 *   C14 • EN                              BLB ★ DE
 *
 * number and rarity over set code, a dot (normal) or a star (foil), and the language. A small network made for exactly
 * these lines says for 64 steps from left to right which sign is there. As the card's printings are known by then, the
 * question isn't "which text is this" but "which printing fits best": misfit() answers it, so a sign that can't be made
 * out costs a little and doesn't spoil the rest.
 */
import { type Layer, runLayers } from './nn.ts';
import { cardArea, type Picture, type Quad, sampleArea } from './picture.ts';

/** the part of the card the network reads, in millimetres, and its size in pixels */
const AREA = [2.2, 80.8, 14.2, 86.05] as const;
const W = 128;
const H = 56;
export const STEPS = 64;

/** "." is the dot, "*" the star, "@" the planeswalker mark in front of the number on cards of The List */
export const SIGNS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ.*@';
const N = SIGNS.length + 1;
export const DOT = SIGNS.indexOf('.') + 1;
export const STAR = SIGNS.indexOf('*') + 1;

/** the signs allowed in one place of a text (numbers of the network's outputs; 0 is "nothing") */
export type Place = readonly number[];
export const signsOf = (text: string): Place[] => [...text].map((c) => [SIGNS.indexOf(c) + 1]);
export const LETTER: Place = Array.from({ length: 26 }, (_, i) => 11 + i);

export interface SetLine {
  /** natural logarithm of each sign's probability: 64 steps × 40 */
  top: Float32Array;
  bottom: Float32Array;
}

export function readSetLine(nets: Record<string, Layer[]>, pic: Picture, card: Quad): SetLine {
  const rgb = sampleArea(pic, cardArea(card, ...AREA), W, H);
  const n = W * H;
  const d = new Float32Array(n);
  let sum = 0;
  let sq = 0;
  for (let i = 0; i < n; i++) {
    const v = 0.299 * rgb[i] + 0.587 * rgb[n + i] + 0.114 * rgb[2 * n + i];
    d[i] = v;
    sum += v;
    sq += v * v;
  }
  const mean = sum / n;
  const dev = Math.sqrt(Math.max(0, sq / n - mean * mean)) + 4;
  for (let i = 0; i < n; i++) d[i] = (d[i] - mean) / dev;
  const body = runLayers(nets['line.body'], { c: 1, h: H, w: W, d });
  return { top: logShares(runLayers(nets['line.top'], body).d), bottom: logShares(runLayers(nets['line.bottom'], body).d) };
}

/** channels × steps of scores → steps × channels of logarithms of probabilities */
function logShares(y: Float32Array): Float32Array {
  const out = new Float32Array(STEPS * N);
  for (let t = 0; t < STEPS; t++) {
    let top = -Infinity;
    for (let c = 0; c < N; c++) top = Math.max(top, y[c * STEPS + t]);
    let s = 0;
    for (let c = 0; c < N; c++) s += Math.exp(y[c * STEPS + t] - top);
    for (let c = 0; c < N; c++) out[t * N + c] = y[c * STEPS + t] - top - Math.log(s);
  }
  return out;
}

const likeliest = (lp: Float32Array, t: number): number => {
  let b = 0;
  for (let c = 1; c < N; c++) if (lp[t * N + c] > lp[t * N + b]) b = c;
  return b;
};

/** The likeliest text. */
export function readSigns(lp: Float32Array): string {
  let s = '';
  for (let t = 0, last = 0; t < STEPS; t++) {
    const c = likeliest(lp, t);
    if (c && c !== last) s += SIGNS[c - 1];
    last = c;
  }
  return s;
}

/** Set code and number as they are printed: "U 0146" over "BLB • EN" is number 146 of blb. Null when they can't be made out. */
export function printedText(line: SetLine): { set: string; cn: string } | null {
  const cn = readSigns(line.top).match(/\d{2,4}/)?.[0].replace(/^0+(?=\d)/, '');
  const set = readSigns(line.bottom).match(/^([A-Z0-9]{3,5})[.*]/)?.[1].toLowerCase();
  return cn && set ? { set, cn } : null;
}

/**
 * How badly a text fits what was seen: 0 = it is the likeliest reading, 5 = e⁵ ≈ 150 times less likely than that one.
 * With `openEnd` anything may follow the text.
 */
export function misfit(lp: Float32Array, text: readonly Place[], openEnd = false): number {
  // the best way to spread the text over the steps: places are separated by "nothing" (needed only between equal signs)
  const L = 2 * text.length + 1;
  if (text.length > STEPS / 2) return Infinity;
  let at = new Float64Array(L).fill(-Infinity);
  let free = 0; // what the likeliest reading reaches up to here
  let ended = -Infinity; // the text is complete and something else follows
  const score = (t: number, s: number): number => {
    if (s % 2 === 0) return lp[t * N];
    let b = -Infinity;
    for (const c of text[(s - 1) / 2]) b = Math.max(b, lp[t * N + c]);
    return b;
  };
  for (let t = 0; t < STEPS; t++) {
    const best = lp[t * N + likeliest(lp, t)];
    const next = new Float64Array(L).fill(-Infinity);
    if (openEnd && t) ended = Math.max(ended, at[L - 1], L > 1 ? at[L - 2] : -Infinity) + best;
    for (let s = 0; s < L; s++) {
      let from = t ? at[s] : s < 2 ? 0 : -Infinity;
      if (t && s) from = Math.max(from, at[s - 1]);
      // straight from one sign to the next, unless both could be the same sign
      if (t && s > 1 && s % 2 && !text[(s - 1) / 2].some((c) => text[(s - 3) / 2].includes(c))) from = Math.max(from, at[s - 2]);
      if (from > -Infinity) next[s] = from + score(t, s);
    }
    at = next;
    free += best;
  }
  const end = Math.max(at[L - 1], L > 1 ? at[L - 2] : -Infinity, ended);
  return end === -Infinity ? Infinity : Math.max(0, free - end);
}
