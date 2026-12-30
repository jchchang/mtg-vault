import { describe, expect, it } from 'vitest';
import { FP_BYTES, fingerprint, packFingerprint } from './fingerprint';
import type { Picture, Quad } from './picture';
import { type Eyes, openEyes, readCard, TITLE_H, TITLE_W } from './read';
import { encodeTable } from './table';
import { cornerError, netsFile, photo, random } from './testing';

const nets = netsFile();
const FULL: Quad = [0, 0, 126, 0, 126, 176, 0, 176];
/** a table of 40 drawn cards; number 7 exists twice with the same picture */
const table = (eyes: Pick<Eyes, 'print'>) => encodeTable({
  built: '', symbols: [], sets: { aaa: { icon: 'a' }, bbb: { icon: 'b' } },
  looks: Array.from({ length: 40 }, (_, i) => ({
    name: `Card ${i}`, print: packFingerprint(fingerprint(eyes.print, photo(126, 176, FULL, i, [0, 0, 0]), FULL)),
    cards: (i === 7 ? ['aaa', 'bbb'] : ['aaa']).map((set) => ({ set, cn: String(i), rarity: 'rare' as const, finishes: ['nonfoil' as const], line: false })),
  })),
}).buffer as ArrayBuffer;
const one = { set: 'aaa', cn: '1', rarity: 'rare' as const, finishes: [], line: false };
const blank = openEyes(nets, encodeTable({ built: '', sets: { aaa: { icon: 'a' } }, looks: [{ name: 'x', print: new Uint8Array(FP_BYTES), cards: [one] }], symbols: [] }).buffer as ArrayBuffer);
const eyes = openEyes(nets, table(blank));
const CARD: Quad = [150, 190, 910, 240, 860, 1290, 110, 1220]; // on a 1080 × 1440 camera picture
const shot = (seed: number, at: Quad | null = CARD): Picture => photo(1080, 1440, at, seed, [96, 82, 70]);

describe('reading a card from one camera picture', () => {
  it('names the card and says where it is', () => {
    const r = readCard(eyes, shot(12));
    expect(r).toMatchObject({ by: 'picture', best: { name: 'Card 12' } });
    expect(r.best!.sim).toBeGreaterThan(0.75);
    expect(r.best!.gap).toBeGreaterThan(0.1);
    expect(cornerError(r.card!, CARD)).toBeLessThan(0.03);
    expect(r.versions.map((v) => v.printing.set)).toEqual(['aaa']);
    expect(r.versions[0].share).toBe(1);
  });

  it('lists all versions when the picture can’t tell them apart', () => {
    const r = readCard(eyes, shot(7));
    expect(r.versions.map((v) => v.printing.set).sort()).toEqual(['aaa', 'bbb']);
    expect(r.versions[0].share).toBeLessThan(0.7);
  });

  it('reads a card held upside down', () => {
    const r = readCard(eyes, shot(21, [...CARD.slice(4), ...CARD.slice(0, 4)]));
    expect(r.best?.name).toBe('Card 21');
    expect(cornerError(r.card!, [...CARD.slice(4), ...CARD.slice(0, 4)])).toBeLessThan(0.03);
  });

  it('sees no card on an empty table, and a card it doesn’t know as unknown', () => {
    expect(readCard(eyes, shot(1, null))).toMatchObject({ card: null, best: null, by: null, versions: [] });
    const r = readCard(eyes, shot(99));
    expect(r.card).not.toBeNull();
    expect(r).toMatchObject({ by: null, versions: [] });
  });

  it('a card its picture can’t tell is known by its name; a clear picture needs no name', () => {
    const r = readCard(eyes, shot(99), { name: 'Card 7' });
    expect(r).toMatchObject({ by: 'words', best: { name: 'Card 7' } });
    expect(r.versions.map((v) => v.printing.set).sort()).toEqual(['aaa', 'bbb']);
    expect(readCard(eyes, shot(12), { name: 'Card 7' })).toMatchObject({ by: 'picture', best: { name: 'Card 12' } });
    // a card that came out after the table was made
    expect(readCard(eyes, shot(99), { name: 'Brand New Card' })).toMatchObject({ by: 'words', best: { name: 'Brand New Card' }, versions: [] });
  });

  it('cuts out the title line for the text reader when asked', () => {
    const r = readCard(eyes, shot(12), { title: true });
    expect(r.title).toHaveLength(TITLE_W * TITLE_H);
    const dark = [...r.title!].filter((v) => v < 90).length / r.title!.length;
    expect(dark).toBeGreaterThan(0.03);
    expect(dark).toBeLessThan(0.5);
    expect(readCard(eyes, shot(12)).title).toBeUndefined();
  });

  it('also takes a wide picture (a computer’s camera): it looks at the middle', () => {
    const at: Quad = [470, 60, 820, 64, 816, 556, 466, 552];
    const r = readCard(eyes, photo(1280, 720, at, 30, [150, 150, 145]));
    expect(r.best?.name).toBe('Card 30');
  });

  it('stays correct over many random positions', () => {
    const rnd = random(77);
    let right = 0;
    for (let i = 0; i < 12; i++) {
      const w = 520 + rnd() * 380;
      const x = 540 - w / 2 + (rnd() - 0.5) * 100;
      const y = 720 - (w * 88) / 126 + (rnd() - 0.5) * 100;
      const j = () => (rnd() - 0.5) * 50;
      const at = [x + j(), y + j(), x + w + j(), y + j(), x + w + j(), y + (w * 88) / 63 + j(), x + j(), y + (w * 88) / 63 + j()];
      right += +(readCard(eyes, shot(i + 10, at)).best?.name === `Card ${i + 10}`);
    }
    expect(right).toBeGreaterThanOrEqual(11);
  });
});
