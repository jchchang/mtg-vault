import { describe, expect, it } from 'vitest';
import { FP_BYTES, fingerprint, LookTable, packFingerprint, printNet } from './fingerprint';
import { readNets } from './nn';
import type { Picture, Quad } from './picture';
import { netsFile, photo, random } from './testing';

const net = printNet(readNets(netsFile()));
const CARD: Quad = [20, 25, 200, 25, 200, 276, 20, 276];
const TILT: Quad = [32, 20, 212, 36, 196, 288, 16, 270];
const seen = (seed: number, at: Quad = CARD, light = 1): Picture => photo(230, 310, at, seed, [90, 90, 90], light);
const table = (seeds: number[]) => {
  const bytes = new Uint8Array(seeds.length * FP_BYTES);
  seeds.forEach((s, i) => bytes.set(packFingerprint(fingerprint(net, seen(s), CARD)), i * FP_BYTES));
  return new LookTable(net, bytes);
};

describe('recognising a card by its picture', () => {
  const seeds = Array.from({ length: 60 }, (_, i) => i + 1);
  const looks = table(seeds);

  it('finds the card again when it is tilted, darker or a little off its outline', () => {
    for (const s of [3, 17, 42, 58]) {
      const off = TILT.map((v, i) => v + (i % 3) - 1);
      for (const f of [fingerprint(net, seen(s, TILT), TILT), fingerprint(net, seen(s, CARD, 0.55), CARD), fingerprint(net, seen(s, TILT), off)]) {
        const [best, next] = looks.search(f, 2);
        expect(best.look).toBe(s - 1);
        expect(best.sim).toBeGreaterThan(0.8);
        expect(best.sim - next.sim).toBeGreaterThan(0.1);
      }
    }
  });

  it('the quick search gives the same best answers as comparing with every card', () => {
    const r = random(4);
    const bytes = Uint8Array.from({ length: 5000 * FP_BYTES }, () => (1 + Math.floor(r() * 15)) * 16 + 1 + Math.floor(r() * 15));
    bytes.set(packFingerprint(fingerprint(net, seen(9), CARD)), 1234 * FP_BYTES);
    const many = new LookTable(net, bytes);
    const f = fingerprint(net, seen(9, TILT), TILT);
    const all = Array.from({ length: 5000 }, (_, i) => many.similarity(f, i));
    const best = many.search(f, 3);
    expect(best[0].look).toBe(1234);
    expect(best[0].sim).toBeCloseTo(Math.max(...all), 6);
    expect(best.map((b) => b.sim)).toEqual([...best.map((b) => b.sim)].sort((a, b) => b - a));
  });

  it('packs each number into four bits, −7 to 7', () => {
    const f = new Float32Array(96);
    f.set([0, 7, -7, 3.4, 99, -99]);
    const p = packFingerprint(f);
    expect(p).toHaveLength(48);
    expect([...p.slice(0, 3)]).toEqual([0x8f, 0x1b, 0xf1]);
  });
});
