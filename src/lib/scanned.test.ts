import { describe, expect, it } from 'vitest';
import { MAX_SCANNED, type ScannedCard, scannedTotals, upsertScanned } from './scanned';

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
