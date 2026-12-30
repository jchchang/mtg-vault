import { describe, expect, it } from 'vitest';
import { readNets } from './nn';
import type { Quad } from './picture';
import { stampSeen, symbolCode, symbolMatch } from './symbol';
import { netsFile, photo, type Paint, shape } from './testing';

const nets = readNets(netsFile());
const CARD: Quad = [150, 190, 910, 240, 860, 1290, 110, 1220];
const ring = (n: number, inner: number, turn = 0): [number, number][] =>
  Array.from({ length: 2 * n }, (_, i) => [Math.sin((i * Math.PI) / n + turn) * (i % 2 ? inner : 1), -Math.cos((i * Math.PI) / n + turn) * (i % 2 ? inner : 1)]);
const BLACK: [number, number, number] = [15, 15, 15];
const GOLD: [number, number, number] = [190, 150, 60];
const symbol = (points: [number, number][], colour: [number, number, number]): Paint => shape(points, 56.6, 52, 4, colour);
const star = ring(5, 0.4);
const cross: [number, number][] = [[-0.35, -1], [0.35, -1], [0.35, -0.35], [1, -0.35], [1, 0.35], [0.35, 0.35], [0.35, 1], [-0.35, 1], [-0.35, 0.35], [-1, 0.35], [-1, -0.35], [-0.35, -0.35]];
const code = (paint: Paint[], light = 1, seed = 5, at: Quad = CARD) => symbolCode(nets, photo(1080, 1440, at, seed, [96, 82, 70], light, paint), at);
const packed = (f: Float32Array) => Int8Array.from(f, (v) => Math.round((v / Math.max(...f.map(Math.abs))) * 127));

describe('the set symbol', () => {
  it('the same symbol is alike on another card, in another light and place; other symbols aren’t', () => {
    const table = packed(code([symbol(star, BLACK)]));
    const near: Quad = [230, 260, 830, 250, 850, 1100, 220, 1090];
    const same = symbolMatch(code([symbol(star, BLACK)], 0.7, 8, near), table);
    const other = symbolMatch(code([symbol(cross, BLACK)], 0.7, 8, near), table);
    const none = symbolMatch(code([], 0.7, 8, near), table);
    expect(same).toBeGreaterThan(0.8);
    expect(same - other).toBeGreaterThan(0.2);
    expect(same - none).toBeGreaterThan(0.2);
  });

  it('the rarity colour counts too', () => {
    const table = packed(code([symbol(star, GOLD)]));
    expect(symbolMatch(code([symbol(star, GOLD)], 0.8, 8), table)).toBeGreaterThan(symbolMatch(code([symbol(star, BLACK)], 0.8, 8), table) + 0.1);
  });
});

describe('the stamp of promo cards', () => {
  // the planeswalker mark, roughly: five spikes like fingers, joined to a point at the bottom
  const mark: [number, number][] = [[0, 1], [-0.7, 0], [-0.75, -0.6], [-0.55, -0.05], [-0.4, -0.85], [-0.2, -0.1], [0, -1], [0.2, -0.1], [0.4, -0.85], [0.55, -0.05], [0.75, -0.6], [0.7, 0]];
  const seen = (paint: Paint[], seed: number) => [...stampSeen(nets, photo(1080, 1440, CARD, seed, [96, 82, 70], 1, paint), CARD)].map((v) => Math.exp(v));

  it('sees none on an ordinary card, and the planeswalker mark of a promo pack', () => {
    for (const seed of [3, 4, 6]) {
      const plain = seen([], seed);
      expect(plain.reduce((a, b) => a + b)).toBeCloseTo(1, 4);
      expect(plain[0]).toBeGreaterThan(0.7);
      expect(seen([shape(mark, 55.2, 42, 6, [225, 215, 200])], seed)[1]).toBeGreaterThan(0.5);
    }
  });
});
