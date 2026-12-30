import { describe, expect, it } from 'vitest';
import { FP_BYTES, FP_SIZE, type PrintNet } from './fingerprint';
import { CardTable, encodeTable, type TableInput } from './table';

const net: PrintNet = { matrix: [], weight: new Float32Array(FP_SIZE).fill(1) };
const print = (n: number) => new Uint8Array(FP_BYTES).fill(n);
const INPUT: TableInput = {
  built: '2026-12-30T00:00:00Z',
  sets: { ltr: { icon: 'ltr.svg' }, pltr: { icon: 'ltr.svg' }, m10: { icon: 'm10.svg' }, pm10: { icon: 'm10.svg' }, sum: { icon: 'sum.svg' }, plst: { icon: 'plst.svg' } },
  looks: [
    { name: 'The One Ring', print: print(0x91), cards: [{ set: 'ltr', cn: '246', rarity: 'mythic', finishes: ['nonfoil', 'foil'], line: true }, { set: 'pltr', cn: '246s', rarity: 'mythic', finishes: ['foil'], line: true, stamp: 'date?' }, { set: 'pltr', cn: '246p', rarity: 'mythic', finishes: ['nonfoil', 'foil'], line: true, stamp: 'mark' }] },
    { name: 'Llanowar Elves', print: print(0x77), cards: [{ set: 'm10', cn: '189', rarity: 'common', finishes: ['nonfoil', 'foil'], line: false }, { set: 'sum', cn: '206', rarity: 'common', finishes: ['nonfoil'], line: false, scarce: true }, { set: 'pm10', cn: '189', rarity: 'rare', finishes: ['foil'], line: false, stamp: 'date' }] },
    { name: 'The One Ring', print: print(0x2c), cards: [{ set: 'ltr', cn: '791', rarity: 'mythic', finishes: ['foil'], line: true }] },
    { name: 'Æther Vial', print: print(0x3d), cards: [{ set: 'plst', cn: 'DST-91', rarity: 'uncommon', finishes: ['nonfoil'], line: true }] },
  ],
  symbols: [{ icon: 'ltr.svg', rarity: 'mythic', code: Int8Array.from({ length: 48 }, (_, i) => i - 24) }],
};
const file = encodeTable(INPUT);
const t = new CardTable(net, file.buffer as ArrayBuffer);

describe('the table of all cards', () => {
  it('keeps every look with its name and versions', () => {
    expect(t.looks.size).toBe(4);
    const all = Array.from({ length: 4 }, (_, i) => `${t.name(i)}: ${t.printings(i).map((p) => `${p.set} ${p.cn} ${p.rarity} ${p.finishes.join('/')}${p.line ? ' line' : ''}${p.stamp ? ` ${p.stamp}` : ''}${p.scarce ? ' scarce' : ''}`).join(', ')}`);
    expect(all.sort()).toEqual([
      'Llanowar Elves: m10 189 common nonfoil/foil, sum 206 common nonfoil scarce, pm10 189 rare foil date',
      'The One Ring: ltr 246 mythic nonfoil/foil line, pltr 246s mythic foil line date?, pltr 246p mythic nonfoil/foil line mark',
      'The One Ring: ltr 791 mythic foil line',
      'Æther Vial: plst DST-91 uncommon nonfoil line',
    ]);
  });

  it('finds all looks of a card from one of them, and from its name', () => {
    const ring = t.looksOf('The One Ring');
    expect(ring).toHaveLength(2);
    expect(t.sameName(ring[1])).toEqual(ring);
    expect(ring.flatMap((l) => t.printings(l).map((p) => p.cn)).sort()).toEqual(['246', '246p', '246s', '791']);
    expect(t.looksOf('Black Lotus')).toEqual([]);
  });

  it('keeps each fingerprint with its own look', () => {
    const f = new Float32Array(FP_SIZE).map((_, i) => (i % 2 ? 4 : -6)); // = 0x2c
    expect(t.printings(t.looks.search(f, 1)[0].look)[0].cn).toBe('791');
  });

  it('knows the symbols by set and rarity', () => {
    expect(t.symbol('pltr', 'mythic')?.[3]).toBe(-21); // the promo set uses the same symbol
    expect(t.symbol('ltr', 'common')).toBeNull();
    expect(t.symbol('m10', 'common')).toBeNull();
  });

  it('refuses a damaged file', () => {
    expect(() => new CardTable(net, new TextEncoder().encode('<!doctype html><p>404').buffer as ArrayBuffer)).toThrow(/damaged/);
    expect(() => new CardTable(net, file.slice(0, file.length - 9).buffer as ArrayBuffer)).toThrow(/damaged/);
  });
});
