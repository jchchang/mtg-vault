import { describe, expect, it } from 'vitest';
import { type BulkCard, buildScanTable, lookHash, readScanRefs, scanLooks, symbolCards } from '../../../scripts/lib/scan-table.mjs';
import { FP_BYTES, FP_SIZE, type PrintNet } from './fingerprint';
import { CardTable } from './table';

const card = (id: string, o: Partial<BulkCard> = {}): BulkCard => ({
  id, name: 'Sol Ring', set: 'c21', set_type: 'commander', collector_number: '263', released_at: '2021-04-23', layout: 'normal', lang: 'en', rarity: 'uncommon',
  frame: '2015', border_color: 'black', games: ['paper'], finishes: ['nonfoil'], image_status: 'highres_scan', illustration_id: 'art-1', image_uris: { thumb: 'https://x/thumb.webp?1' }, ...o,
});
const show = (cards: BulkCard[]) => scanLooks(cards).map((l) => `${l.name} [${l.id}${l.back ? ' back' : ''}] ${l.cards.map((c) => `${c.set} ${c.cn}`).join(', ')}`);

describe('which cards the scanner knows', () => {
  it('printings with the same art, frame and border are one look; another art or a special frame is another', () => {
    expect(show([
      card('a'), card('b', { set: 'c20', collector_number: '252' }),
      card('c', { set: 'c19', collector_number: '221', illustration_id: 'art-2' }),
      card('d', { set: 'ltc', collector_number: '409', border_color: 'borderless' }),
      card('e', { set: 'cmr', collector_number: '472', frame_effects: ['extendedart'] }),
      card('f', { set: 'cmd', collector_number: '261', frame: '2003', released_at: '2011-06-17' }),
    ])).toEqual(['Sol Ring [a] c21 263, c20 252', 'Sol Ring [c] c19 221', 'Sol Ring [d] ltc 409', 'Sol Ring [e] cmr 472', 'Sol Ring [f] cmd 261']);
  });

  it('takes the best picture of a look', () => {
    expect(show([card('low', { image_status: 'lowres' }), card('good', { set: 'c20', collector_number: '252' })])).toEqual(['Sol Ring [good] c21 263, c20 252']);
  });

  it('leaves out what can’t be on the table: digital cards, giant cards, art cards, cards without a picture', () => {
    expect(show([
      card('a', { games: ['mtgo'] }), card('b', { oversized: true }), card('c', { layout: 'art_series', set_type: 'memorabilia' }), card('d', { layout: 'front_card' }),
      card('e', { image_status: 'missing' }), card('f', { image_status: 'placeholder' }),
    ])).toEqual([]);
  });

  it('knows both sides of a double-faced card, under the card’s full name', () => {
    const two = card('t', { name: 'Delver of Secrets // Insectile Aberration', layout: 'transform', illustration_id: undefined, image_uris: undefined, card_faces: [{ illustration_id: 'x', image_uris: { thumb: 'https://x/f.webp?5' } }, { illustration_id: 'y', image_uris: { thumb: 'https://x/b.webp?5' } }] });
    expect(show([two])).toEqual(['Delver of Secrets // Insectile Aberration [t] c21 263', 'Delver of Secrets // Insectile Aberration [t back] c21 263']);
  });

  it('notes what helps to tell versions apart: the set line, stamped promos, rarity and finishes', () => {
    const of = (o: Partial<BulkCard>) => scanLooks([card('a', o)])[0].cards[0];
    expect(of({})).toEqual({ set: 'c21', cn: '263', rarity: 'uncommon', finishes: ['nonfoil'], line: true });
    expect(of({ released_at: '2013-11-01' }).line).toBe(false);
    expect(of({ frame: '1997' }).line).toBe(false);
    expect(of({ promo_types: ['boosterfun'] }).stamp).toBeUndefined();
    expect(of({ set: 'pbro', collector_number: '81p', promo_types: ['promopack', 'stamped'] }).stamp).toBe('mark');
    expect(of({ set: 'peld', collector_number: '81s', released_at: '2019-10-04', promo_types: ['prerelease', 'datestamped'] }).stamp).toBe('date');
    // Scryfall's pictures of newer ones don't show the date, so it isn't certain that the card does
    expect(of({ set: 'pbro', collector_number: '81s', released_at: '2022-11-18', promo_types: ['prerelease', 'datestamped'] }).stamp).toBe('date?');
    expect(of({ set: 'sum', set_type: 'core' }).scarce).toBe(true);
    expect(of({ set: 'cei', set_type: 'memorabilia' }).scarce).toBe(true);
    expect(of({ promo_types: ['serialized', 'doublerainbow'] }).scarce).toBe(true);
    expect(of({ set: 'mkm', collector_number: '213†', variation: true }).scarce).toBe(true); // a misprint
    expect(of({ set: 'tltr', set_type: 'token', layout: 'token', rarity: 'common' }).rarity).toBe('token');
    expect(of({ rarity: 'bonus', finishes: ['foil', 'etched', 'glossy'] })).toMatchObject({ rarity: 'special', finishes: ['foil', 'etched'] });
  });

  it('gives a look the same number every day, whichever printing it is taken from', () => {
    const [a] = scanLooks([card('a')]);
    const [b] = scanLooks([card('z', { set: 'c20' }), card('a')]);
    expect(lookHash(a)).toBe(lookHash(b));
    expect(lookHash(a)).toMatch(/^[0-9a-f]{16}$/);
    expect(lookHash(scanLooks([card('a', { border_color: 'borderless' })])[0])).not.toBe(lookHash(a));
  });
});

describe('the pictures the set symbols are taken from', () => {
  const sets = { c21: { icon: 'c21' }, plst: { icon: 'plst' }, tc21: { icon: 'c21' }, dom: { icon: 'dom' } };
  const from = (cards: BulkCard[]) => Object.fromEntries(symbolCards(cards, sets).map((s) => [`${s.icon} ${s.rarity}`, s.cards.map((c) => c.id)]));

  it('up to three ordinary cards per symbol and rarity, good scans only', () => {
    expect(from([
      ...['e', 'd', 'c', 'b', 'a'].map((id) => card(id, { image_uris: { thumb: `https://cards.scryfall.io/thumb/front/${id}.webp?1` } })),
      card('low', { rarity: 'rare', image_status: 'lowres' }), card('ok', { rarity: 'rare' }),
      card('x1', { set: 'dom', frame_effects: ['showcase'] }), card('x2', { set: 'dom', full_art: true }), card('x3', { set: 'dom', layout: 'saga' }),
    ])).toEqual({ 'c21 uncommon': ['a', 'b', 'c'], 'c21 rare': ['ok'] });
  });

  it('plain cards first, but where a set only has special ones, those', () => {
    expect(from([
      card('b1', { border_color: 'borderless' }), card('b2', { promo_types: ['boosterfun'] }), card('p1', { promo_types: ['universesbeyond'] }), card('p2', { frame_effects: ['legendary'] }), card('p3'),
      card('d1', { set: 'dom', frame_effects: ['extendedart'], promo_types: ['boosterfun'] }),
    ])).toEqual({ 'c21 uncommon': ['p1', 'p2', 'p3'], 'dom uncommon': ['d1'] });
  });

  it('not from cards that carry another set’s symbol, or a different one: The List, tokens, promos', () => {
    expect(from([card('a', { set: 'plst', collector_number: 'C21-263' }), card('b', { set: 'tc21', set_type: 'token' }), card('c', { promo_types: ['prerelease', 'datestamped'] })])).toEqual({});
  });
});

describe('building the table day by day', () => {
  const net: PrintNet = { matrix: [], weight: new Float32Array(FP_SIZE).fill(1) };
  const sets = { c21: { icon: 'c21' }, c20: { icon: 'c20' } };
  /** a picture service that notes what it was asked for: a print or symbol code made from the address */
  const service = (broken: string[] = []) => {
    const asked: string[] = [];
    const compute = async (kind: string, urls: string[]) => urls.map((u) => {
      asked.push(`${kind} ${u}`);
      if (broken.some((b) => u.includes(b))) return null;
      return kind === 'print' ? new Uint8Array(FP_BYTES).fill(u.length) : new Float32Array(48).fill(u.length);
    });
    return { asked, compute };
  };
  const url = (id: string, v = 1) => ({ image_uris: { thumb: `https://cards.scryfall.io/thumb/front/${id}.webp?${v}` } });
  const day1 = [card('a', url('a')), card('b', { ...url('bb'), set: 'c20', illustration_id: 'art-2', image_status: 'lowres' })];
  const table = (f: Uint8Array) => new CardTable(net, f.slice().buffer as ArrayBuffer);

  it('the first time every picture is fetched, later only new cards and better scans', async () => {
    const one = service();
    const first = await buildScanTable({ cards: day1, sets, refs: null, nets: 'n1', compute: one.compute });
    expect(one.asked).toEqual(['print https://cards.scryfall.io/thumb/front/a.webp?1', 'print https://cards.scryfall.io/thumb/front/bb.webp?1', 'symbol https://cards.scryfall.io/display/front/a.webp?1']);
    expect(first.stats).toMatchObject({ looks: 2, printings: 2, symbols: 1, fetched: 3, failed: 0 });
    expect(table(first.table).looksOf('Sol Ring')).toHaveLength(2);

    const two = service();
    const same = await buildScanTable({ cards: day1, sets, refs: readScanRefs(first.refs), nets: 'n1', compute: two.compute });
    expect(two.asked).toEqual([]);
    expect(table(same.table).symbol('c21', 'uncommon')).toEqual(table(first.table).symbol('c21', 'uncommon'));

    const three = service();
    const day2 = [day1[0], { ...day1[1], ...url('bb', 2), image_status: 'highres_scan' }, card('new', { ...url('new'), illustration_id: 'art-3' })];
    const next = await buildScanTable({ cards: day2, sets, refs: readScanRefs(same.refs), nets: 'n1', compute: three.compute });
    expect(three.asked.filter((a) => a.startsWith('print'))).toEqual(['print https://cards.scryfall.io/thumb/front/bb.webp?2', 'print https://cards.scryfall.io/thumb/front/new.webp?1']);
    expect(next.stats.looks).toBe(3);
  });

  it('starts over when the networks changed, as their numbers mean something else then', async () => {
    const first = await buildScanTable({ cards: day1, sets, refs: null, nets: 'n1', compute: service().compute });
    const again = service();
    await buildScanTable({ cards: day1, sets, refs: readScanRefs(first.refs), nets: 'n2', compute: again.compute });
    expect(again.asked).toHaveLength(3);
  });

  it('a picture that can’t be fetched is tried again the next day; the old one is kept if there is one', async () => {
    const first = await buildScanTable({ cards: day1, sets, refs: null, nets: 'n1', compute: service(['bb']).compute });
    expect(first.stats).toMatchObject({ looks: 1, failed: 1 });
    const second = service();
    const full = await buildScanTable({ cards: day1, sets, refs: readScanRefs(first.refs), nets: 'n1', compute: second.compute });
    expect(second.asked).toEqual(['print https://cards.scryfall.io/thumb/front/bb.webp?1']);
    const better = [day1[0], { ...day1[1], ...url('bb', 2), image_status: 'highres_scan' }];
    const kept = await buildScanTable({ cards: better, sets, refs: readScanRefs(full.refs), nets: 'n1', compute: service(['bb']).compute });
    expect(kept.stats.looks).toBe(2);
  });

  it('refuses something that isn’t its own file', () => {
    expect(() => readScanRefs(new TextEncoder().encode('<!doctype html><p>404, nothing here'))).toThrow(/damaged/);
  });
});
