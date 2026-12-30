import { describe, expect, it } from 'vitest';
import { buildThumbs } from '../../scripts/lib/catalog.mjs';
import { nameHash, ThumbDB } from './thumbs';

const card = (name: string, id: string, over: { layout?: string; set_type?: string } = {}) => ({ name, id, layout: 'normal', set_type: 'expansion', ...over });
const RING = 'd5806e68-1054-458e-866d-1f2470f682b2';
const id = (n: number) => `${n.toString(16).padStart(8, '0')}-0a0b-4c0d-8e0f-${(n * 7).toString(16).padStart(12, '0')}`;
const db = (cards: ReturnType<typeof card>[]) => new ThumbDB(buildThumbs(cards));

describe('pictures for the type-ahead lists (thumbs.bin)', () => {
  it('gives the Scryfall id of the card a name opens, or null for a name it does not have', () => {
    const t = db([card('Sol Ring', id(1)), card('The One Ring', RING), card("Atraxa, Praetors' Voice", id(3))]);
    expect(t.id('The One Ring')).toBe(RING);
    expect(t.id('Sol Ring')).toBe(id(1));
    expect(t.id("Atraxa, Praetors' Voice")).toBe(id(3));
    expect(t.id('Card From Next Year')).toBeNull();
    expect(t.id('')).toBeNull();
  });

  it('a normal card wins over a joke card or a token of the same name, whatever the order', () => {
    const joke = card('Red Herring', id(1), { set_type: 'funny' });
    const token = card('Red Herring', id(2), { layout: 'token', set_type: 'token' });
    const real = card('Red Herring', id(3));
    expect(db([joke, token, real]).id('Red Herring')).toBe(id(3));
    expect(db([real, token, joke]).id('Red Herring')).toBe(id(3));
    expect(db([token, joke]).id('Red Herring')).toBe(id(1));
    expect(db([token]).id('Red Herring')).toBe(id(2));
  });

  it('leaves out art cards and pack dividers: search never lists them', () => {
    const t = db([card('Sol Ring', id(1)), card('Mountain // Mountain', id(2), { layout: 'art_series', set_type: 'memorabilia' }), card('Izzet', id(3), { layout: 'front_card', set_type: 'memorabilia' })]);
    expect(t.id('Mountain // Mountain')).toBeNull();
    expect(t.id('Izzet')).toBeNull();
  });

  it('a name with an extra or unknown back is looked up without it', () => {
    const t = db([card('Bloomvine Regent // Claim Territory', id(1)), card('Fire', id(2)), card('Delver of Secrets // Insectile Aberration', id(3))]);
    expect(t.id('Bloomvine Regent // Claim Territory // Bloomvine Regent')).toBe(id(1));
    expect(t.id('Fire // Something New')).toBe(id(2));
    // …but a front alone doesn't find a card that is only known by both names
    expect(t.id('Delver of Secrets')).toBeNull();
  });

  it('two names with the same hash still get their own pictures (another seed is used)', () => {
    const [a, b] = ['Elvish Llanowar Shadow Storm', 'Ancient Elvish Lotus Counter'];
    expect(nameHash(a, 0)).toBe(nameHash(b, 0)); // a real collision
    const t = db([card(a, id(1)), card(b, id(2))]);
    expect(t.id(a)).toBe(id(1));
    expect(t.id(b)).toBe(id(2));
  });

  it('finds every one of 40,000 names, in about 20 bytes each', () => {
    const cards = Array.from({ length: 40000 }, (_, i) => card(`Card ${i} of the ${i % 97} Isles`, id(i + 1)));
    const file = buildThumbs(cards);
    const t = new ThumbDB(file);
    expect(cards.filter((c) => t.id(c.name) !== c.id)).toEqual([]);
    expect(file.byteLength).toBe(12 + 20 * cards.length);
  });

  it('refuses a file that is not the table, e.g. an error page or a cut-off download', () => {
    const good = buildThumbs([card('Sol Ring', id(1)), card('Mox Opal', id(2))]);
    expect(() => new ThumbDB(new TextEncoder().encode('<!doctype html><title>404</title>').buffer as ArrayBuffer)).toThrow();
    expect(() => new ThumbDB(good.slice(0, good.byteLength - 4))).toThrow();
    expect(() => new ThumbDB(new ArrayBuffer(0))).toThrow();
  });
});
