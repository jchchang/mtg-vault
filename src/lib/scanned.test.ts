import { afterEach, describe, expect, it, vi } from 'vitest';
import { lookUp, MAX_SCANNED, type ScannedCard, scannedFromCard, scannedTotals, scanQuery, swapPrinting, upsertScanned } from './scanned';
import type { ScryfallCard } from './types';
import type { Printing } from './vision/table';
import type { Found } from './vision/tracker';

const row = (sid: string, over: Partial<ScannedCard> = {}): ScannedCard => ({
  key: `${sid}:k`,
  sid,
  oid: `o-${sid}`,
  name: `Card ${sid}`,
  set: 'c21',
  setName: 'Commander 2021',
  cn: '1',
  qty: 1,
  how: 'printing',
  at: 1,
  c: { tcg: null, tcgE: null, usd: 1, usdF: null, usdE: null, eur: null, eurF: null, rarity: 'common' },
  ...over,
});

describe('Scanned list', () => {
  it('a new printing goes on top', () => {
    const { list, row: r } = upsertScanned([row('a')], row('b'));
    expect(list.map((x) => x.sid)).toEqual(['b', 'a']);
    expect(r.sid).toBe('b');
  });

  it('the same printing again is one more copy of its row, moved to the top', () => {
    const { list, row: r } = upsertScanned([row('a'), row('b', { qty: 2 })], row('b', { at: 9 }));
    expect(list.map((x) => `${x.sid}×${x.qty}`)).toEqual(['b×3', 'a×1']);
    expect(r).toMatchObject({ sid: 'b', qty: 3, at: 9, key: 'b:k' });
  });

  it('a printing read from the card beats a guess from the name', () => {
    expect(upsertScanned([row('a', { how: 'name' })], row('a', { how: 'printing' })).row.how).toBe('printing');
    expect(upsertScanned([row('a', { how: 'printing' })], row('a', { how: 'name' })).row.how).toBe('printing');
    expect(upsertScanned([row('a', { how: 'name' })], row('a', { how: 'partial' })).row.how).toBe('partial');
  });

  it('a foil copy and a normal one are different rows', () => {
    const { list } = upsertScanned([row('a', { finish: 'nonfoil' })], row('a', { finish: 'foil' }));
    expect(list.map((x) => `${x.finish}×${x.qty}`)).toEqual(['foil×1', 'nonfoil×1']);
    expect(upsertScanned(list, row('a', { finish: 'nonfoil' })).list.map((x) => `${x.finish}×${x.qty}`)).toEqual(['nonfoil×2', 'foil×1']);
  });

  it(`keeps at most ${MAX_SCANNED} rows`, () => {
    const full = Array.from({ length: MAX_SCANNED }, (_, i) => row(`s${i}`));
    const { list } = upsertScanned(full, row('new'));
    expect(list).toHaveLength(MAX_SCANNED);
    expect(list[0].sid).toBe('new');
    expect(list.some((x) => x.sid === `s${MAX_SCANNED - 1}`)).toBe(false);
  });

  it('totals count copies and rows', () => {
    expect(scannedTotals([row('a', { qty: 3 }), row('b')])).toEqual({ cards: 4, rows: 2 });
  });
});

const card = (id: string, o: Partial<ScryfallCard> = {}): ScryfallCard =>
  ({ id, oracle_id: 'ring', name: 'The One Ring', set: 'ltr', set_name: 'The Lord of the Rings', collector_number: '246', rarity: 'mythic', finishes: ['nonfoil', 'foil'], prices: { usd: '90.00', usd_foil: '120.00' }, ...o }) as ScryfallCard;

describe('the finish the scanner saw', () => {
  const finish = (c: ScryfallCard, seen: 'foil' | 'nonfoil' | null) => scannedFromCard(c, 'printing', 1, { finish: seen }).finish;
  it('a star after the set code means foil, or etched where that is the only shiny one', () => {
    expect(finish(card('a'), 'foil')).toBe('foil');
    expect(finish(card('a'), 'nonfoil')).toBe('nonfoil');
    expect(finish(card('a'), null)).toBe('nonfoil');
    expect(finish(card('a', { finishes: ['nonfoil', 'etched'] }), 'foil')).toBe('etched');
    expect(finish(card('a', { finishes: ['foil'] }), 'nonfoil')).toBe('foil'); // misread: this printing is only made in foil
    expect(finish(card('a', { finishes: ['nonfoil'] }), 'foil')).toBe('nonfoil');
  });
});

describe('choosing another version for a scanned card', () => {
  const list = [row('a', { qty: 2, how: 'partial', finish: 'foil', maybe: [{ set: 'ltr', cn: '246' }] }), row('b', { finish: 'nonfoil' })];

  it('changes the row, which is certain then', () => {
    const { list: after, row: r } = swapPrinting(list, 'a:k', card('c', { collector_number: '451' }))!;
    expect(r).toMatchObject({ key: 'a:k', sid: 'c', cn: '451', qty: 2, how: 'printing', finish: 'foil' });
    expect(r.maybe).toBeUndefined();
    expect(after.map((x) => x.sid)).toEqual(['c', 'b']);
  });

  it('joins a row that already has this version', () => {
    const { list: after, row: r } = swapPrinting([row('a', { qty: 2, how: 'partial', finish: 'nonfoil' }), row('b', { finish: 'nonfoil' })], 'a:k', card('b'))!;
    expect(after).toHaveLength(1);
    expect(r).toMatchObject({ key: 'b:k', sid: 'b', qty: 3 });
  });

  it('the card page is told which row it may change, unless the version is certain', () => {
    expect(scanQuery(row('a'))).toBe('');
    expect(scanQuery(row('a', { how: 'partial' }))).toBe('?scan=partial&row=a%3Ak');
    expect(scanQuery(row('a', { how: 'name' }))).toBe('?scan=name&row=a%3Ak');
  });

  it('does nothing when the row is gone', () => {
    expect(swapPrinting(list, 'gone', card('c'))).toBeNull();
  });
});

describe('from what the scanner found to the card', () => {
  afterEach(() => vi.unstubAllGlobals());
  /** Scryfall with these cards, by "set/number" or name; notes what was asked */
  const scryfall = (cards: Record<string, ScryfallCard>) => {
    const asked: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      const path = decodeURIComponent(url.replace('https://api.scryfall.com/cards/', ''));
      asked.push(path);
      const c = cards[path.startsWith('named') ? new URLSearchParams(path.slice(6)).get('exact')! : path];
      return new Response(JSON.stringify(c ?? { details: 'no' }), { status: c ? 200 : 404 });
    }));
    return asked;
  };
  const version = (set: string, cn: string) => ({ printing: { set, cn, rarity: 'mythic', finishes: [], line: true } as Printing, look: 1, score: 1, share: 1, clues: {} as never });
  const found = (o: Partial<Found>): Found => ({ name: 'The One Ring', versions: [], certain: false, finish: null, printed: null, ...o });

  it('the likeliest version, by set and number', async () => {
    const asked = scryfall({ 't1/246': card('a', { set: 't1' }) });
    expect(await lookUp(found({ versions: [version('t1', '246'), version('t1', '451')], certain: true }))).toMatchObject({ card: { id: 'a' }, how: 'printing' });
    expect(asked).toEqual(['t1/246']);
  });

  it('not certain: the row says so', async () => {
    scryfall({ 't2/246': card('a', { set: 't2' }) });
    expect((await lookUp(found({ versions: [version('t2', '246')] }))).how).toBe('partial');
  });

  it('a printing newer than the table is looked up as it is printed on the card, if the name fits', async () => {
    scryfall({ 'new/12': card('n', { set: 'new', collector_number: '12' }), 't3/246': card('a', { set: 't3' }), 'oth/9': card('o', { set: 'oth', name: 'Something Else' }) });
    const versions = [version('t3', '246')];
    expect(await lookUp(found({ versions, printed: { set: 'new', cn: '12' } }))).toMatchObject({ card: { id: 'n' }, how: 'printing' });
    expect(await lookUp(found({ versions, printed: { set: 'oth', cn: '9' } }))).toMatchObject({ card: { id: 'a' }, how: 'partial' });
    expect(await lookUp(found({ versions, printed: { set: 'nil', cn: '9' } }))).toMatchObject({ card: { id: 'a' }, how: 'partial' });
  });

  it('only a name: Scryfall’s usual printing of it', async () => {
    scryfall({ 'The One Ring': card('usual') });
    expect(await lookUp(found({}))).toMatchObject({ card: { id: 'usual' }, how: 'name' });
  });
});
