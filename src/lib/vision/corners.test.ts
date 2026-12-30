import { describe, expect, it } from 'vitest';
import { cornerNet, findCard, lookForCard } from './corners';
import { readNets } from './nn';
import type { Quad } from './picture';
import { cornerError, netsFile, photo } from './testing';

const nets = readNets(netsFile());
const find = cornerNet(nets, 'find');
const fine = cornerNet(nets, 'fine');
const PLACES: [string, Quad, [number, number, number]][] = [
  ['straight and large', [35, 40, 235, 40, 235, 319, 35, 319], [128, 104, 84]],
  ['tilted and off centre', [58, 52, 220, 70, 204, 301, 42, 276], [60, 84, 60]],
  ['small', [90, 100, 200, 96, 205, 250, 94, 255], [200, 196, 188]],
  ['on a dark table, where the black border can hardly be seen', [40, 45, 232, 50, 228, 318, 36, 313], [22, 21, 22]],
];

describe('finding the card', () => {
  for (const [name, card, table] of PLACES)
    it(`${name}: all four corners within 3% of the card's width`, () => {
      const pic = photo(270, 360, card, 11, table);
      const f = findCard(find, fine, pic);
      expect(f.sure).toBeGreaterThan(0.9);
      expect(cornerError(f.card, card)).toBeLessThan(0.03);
    });

  it('an empty table is not a card', () => {
    expect(findCard(find, fine, photo(270, 360, null)).sure).toBeLessThan(0.5);
  });

  it('a second look at the straightened card is at least as exact as the first', () => {
    const card = PLACES[1][1];
    const pic = photo(270, 360, card, 5);
    const first = lookForCard(find, pic, [0, 0, 270, 0, 270, 360, 0, 360]);
    expect(cornerError(findCard(find, fine, pic).card, card)).toBeLessThan(Math.max(0.012, cornerError(first.card, card)));
  });
});
