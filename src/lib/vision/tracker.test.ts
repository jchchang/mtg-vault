import { describe, expect, it } from 'vitest';
import type { CardRead } from './read';
import type { Printing } from './table';
import { foundIn, Tracker } from './tracker';

const printing = (set: string, cn = '1', o: Partial<Printing> = {}): Printing => ({ set, cn, rarity: 'rare', finishes: ['nonfoil', 'foil'], line: true, ...o });
/** a read of a card: its versions with their scores */
const read = (name: string, versions: Record<string, number>, o: Partial<CardRead> = {}): CardRead => {
  const v = Object.entries(versions).map(([id, score]) => ({ printing: printing(...(id.split(' ') as [string, string])), look: 1, score, share: 0, clues: { picture: 1, number: 0, code: 0, symbol: 0, stamp: 0, promo: 0, scarce: 0 } })).sort((a, b) => b.score - a.score);
  const sum = v.reduce((s, x) => s + Math.exp(x.score - v[0].score), 0);
  for (const x of v) x.share = Math.exp(x.score - v[0].score) / sum;
  return { sure: 1, card: [0, 0, 1, 0, 1, 1, 0, 1], best: { look: 1, name, sim: 0.9, gap: 0.4 }, by: 'picture', versions: v, finish: null, printed: null, ...o };
};
const NOTHING: CardRead = { sure: 0.02, card: null, best: null, by: null, versions: [], finish: null, printed: null };
const unclear = read('Fog', {}, { by: null });
/** feeds reads 100 ms apart and returns what was added, with the number of the read it came with */
const run = (t: Tracker, reads: CardRead[], from = 0) => reads.flatMap((r, i) => {
  const s = t.feed(r, from + i * 100);
  return s.add ? [`${i + 1}: ${s.add.name} ${s.add.versions[0].printing.set}#${s.add.versions[0].printing.cn}${s.add.certain ? '' : '?'}`] : [];
});
const RING = { 'ltr 246': 20, 'ltr 451': 8 };

describe('from pictures to scanned cards', () => {
  it('two pictures that agree are enough', () => {
    expect(run(new Tracker(), [read('The One Ring', RING), read('The One Ring', RING), read('The One Ring', RING)])).toEqual(['2: The One Ring ltr#246']);
  });

  it('one picture isn’t: the camera may only be passing over the card', () => {
    expect(run(new Tracker(), [read('Opt', RING), read('Fog', RING), NOTHING])).toEqual([]);
  });

  it('a card stays the same card while it is in view, also when single pictures fail', () => {
    const a = read('Opt', RING);
    expect(run(new Tracker(), [a, a, a, NOTHING, a, unclear, a, NOTHING, NOTHING, a])).toEqual(['2: Opt ltr#246']);
  });

  it('taken away and shown again it is a second copy', () => {
    const a = read('Opt', RING);
    expect(run(new Tracker(), [a, a, NOTHING, NOTHING, NOTHING, NOTHING, NOTHING, a, a])).toEqual(['2: Opt ltr#246', '9: Opt ltr#246']);
  });

  it('a pause in reading (its page was open) isn’t the card leaving: it doesn’t count again after Back', () => {
    const t = new Tracker();
    const a = read('Opt', RING);
    expect(run(t, [a, a])).toHaveLength(1);
    expect(run(t, [a, a, NOTHING, a], 20_000)).toEqual([]);
    expect(run(t, [NOTHING, NOTHING, a, a], 60_000)).toHaveLength(1); // it was taken away while its page was open
  });

  it('on a slow phone a single failed picture isn’t the card leaving either', () => {
    const t = new Tracker();
    const slow = (reads: CardRead[], from: number) => reads.flatMap((r, i) => (t.feed(r, from + i * 600).add ? [i] : []));
    const a = read('Opt', RING);
    expect(slow([a, a, a, NOTHING, a, a], 0)).toHaveLength(1);
    expect(slow([NOTHING, NOTHING, a, a], 3600)).toHaveLength(1);
  });

  it('the next card counts at once', () => {
    const a = read('Opt', RING);
    const b = read('Fog', { 'm10 180': 9 });
    expect(run(new Tracker(), [a, a, b, b])).toEqual(['2: Opt ltr#246', '4: Fog m10#180']);
  });

  it('another version of the same card counts too, once it is certain', () => {
    const a = read('Sol Ring', { 'c21 263': 20, 'c20 252': 5 });
    const b = read('Sol Ring', { 'c20 252': 20, 'c21 263': 5 });
    const either = read('Sol Ring', { 'c20 252': 9, 'c21 263': 8.7 });
    // (it takes a few pictures more: a card in view for long will be misread now and then)
    expect(run(new Tracker(), [a, a, either, either, either, a, b, b, a, b, b, b, a])).toEqual(['2: Sol Ring c21#263']);
    expect(run(new Tracker(), [a, a, either, a, b, b, b, b, b])).toEqual(['2: Sol Ring c21#263', '8: Sol Ring c20#252']);
  });

  it('looks a little longer when the version isn’t certain, and adds up what it sees', () => {
    const hint = read('Opt', { 'dom 60': 10, 'xln 65': 8.4 });
    expect(hint.versions[0].share).toBeLessThan(0.9);
    expect(run(new Tracker(), Array(12).fill(hint))).toEqual(['3: Opt dom#60']);
    const even = read('Opt', { 'dom 60': 10, 'xln 65': 10 });
    expect(run(new Tracker(), Array(12).fill(even))).toEqual(['9: Opt dom#60?']); // after 0.8 seconds the best guess
  });

  it('seeing the same thing again and again doesn’t make a guess certain', () => {
    const guess = read('Opt', { 'dom 60': 10, 'xln 65': 9.1 });
    expect(run(new Tracker(), Array(30).fill(guess))).toEqual(['9: Opt dom#60?']);
  });

  it('a version that one bad picture misses isn’t lost', () => {
    const good = read('Opt', { 'dom 60': 10, 'xln 65': 8.8 });
    const bad = read('Opt', { 'xln 65': 5, 'm21 59': 4.5 });
    const t = new Tracker();
    const added = [good, bad, good, good, good, good, good, good, good, good].map((r, i) => t.feed(r, i * 100).add).find((x) => x);
    expect(added?.versions[0].printing.set).toBe('dom');
  });

  it('says early which version it will probably be, so its data can be fetched meanwhile', () => {
    const t = new Tracker();
    expect(t.feed(read('Opt', { 'dom 60': 10, 'xln 65': 5 }), 0)).toMatchObject({ state: 'reading', likely: { printing: { set: 'dom', cn: '60' } } });
    expect(new Tracker().feed(read('Opt', { 'dom 60': 10, 'xln 65': 10, 'm21 1': 10 }), 0).likely).toBeNull(); // no idea yet
  });

  it('a single picture (a photo) has to do', () => {
    expect(foundIn(read('Opt', RING, { finish: 'foil' }))).toMatchObject({ name: 'Opt', certain: true, finish: 'foil', printed: null, versions: [{ printing: { cn: '246' } }, { printing: { cn: '451' } }] });
    expect(foundIn(read('Opt', { 'dom 60': 10, 'xln 65': 9.5 }))!.certain).toBe(false);
    expect(foundIn(read('New', {}, { by: 'words', printed: { set: 'xyz', cn: '1' } }))).toMatchObject({ name: 'New', certain: false, printed: { set: 'xyz' } });
    expect(foundIn(unclear)).toBeNull();
    expect(foundIn(NOTHING)).toBeNull();
  });

  it('asks for the words when the picture isn’t clear', () => {
    const t = new Tracker();
    expect(t.feed(unclear, 0)).toMatchObject({ state: 'seen', words: false });
    expect(t.feed(unclear, 100).words).toBe(false);
    expect(t.feed(unclear, 260)).toMatchObject({ state: 'seen', words: true });
    expect(t.feed(read('Opt', RING), 300)).toMatchObject({ state: 'reading', words: false });
    expect(t.feed(NOTHING, 400).state).toBe('none');
  });

  it('adds a card the table doesn’t have too, with what is printed on it', () => {
    const t = new Tracker();
    const r = read('Brand New Card', {}, { by: 'words', printed: { set: 'xyz', cn: '12' } });
    const added = Array.from({ length: 12 }, (_, i) => t.feed(i === 4 ? { ...r, printed: { set: 'xyz', cn: '72' } } : r, i * 100).add).filter((x) => x);
    expect(added).toMatchObject([{ name: 'Brand New Card', versions: [], certain: false, printed: { set: 'xyz', cn: '12' } }]);
  });

  it('keeps the finish that was read', () => {
    const t = new Tracker();
    t.feed(read('Opt', RING, { finish: 'foil' }), 0);
    expect(t.feed(read('Opt', RING), 100).add?.finish).toBe('foil');
  });

  it('forgets the last card when asked (the shutter button adds it again)', () => {
    const t = new Tracker();
    const a = read('Opt', RING);
    expect(run(t, [a, a, a])).toHaveLength(1);
    t.forget();
    expect(run(t, [a, a], 300)).toHaveLength(1);
  });
});
