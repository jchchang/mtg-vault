import { describe, expect, it } from 'vitest';
import type { CardRead, ReadOptions } from './read';
import type { Shot } from './scanner';
import { Session, type Words } from './session';

const NOTHING: CardRead = { sure: 0.02, card: null, best: null, by: null, versions: [], finish: null, printed: null };
const BOX = [0, 0, 1, 0, 1, 1, 0, 1];
const version = { printing: { set: 'm10', cn: '1', rarity: 'rare' as const, finishes: [], line: false }, look: 1, score: 9, share: 1, clues: { picture: 1, number: 0, code: 0, symbol: 0, stamp: 0, promo: 0, scarce: 0 } };
const known = (name: string, by: CardRead['by'] = 'picture'): CardRead => ({ ...NOTHING, sure: 1, card: BOX, best: { look: 1, name, sim: 0.9, gap: 0.4 }, by, versions: [version] });
const unclear = (name = 'Fog'): CardRead => ({ ...known(name, null), versions: [], best: { look: 1, name, sim: 0.4, gap: 0.01 } });
const shot = (): Shot => ({ w: 1, h: 1, px: new ArrayBuffer(4) });
const settle = () => new Promise((r) => setTimeout(r, 0));

/** a scanner that sees `sees`; told a name, it knows an unclear card by it */
class Fake {
  asked: ReadOptions[] = [];
  constructor(public sees: CardRead) {}
  read(_: Shot, o: ReadOptions = {}): Promise<CardRead> {
    this.asked.push(o);
    const r = this.sees;
    if (!r.card || r.by) return Promise.resolve(r);
    return Promise.resolve({ ...(o.name ? known(o.name, 'words') : r), ...(o.title && { title: new Uint8Array(4) }) });
  }
}
/** text reader: answers with these reads, one after the other (the last one again and again) */
const reader = (...answers: (Words | null)[]) => {
  const f = Object.assign(() => (f.n++, Promise.resolve(answers[Math.min(f.n, answers.length) - 1])), { n: 0 });
  return f;
};
/** shows the same scene for a while, a picture every 100 ms */
const show = async (s: Session, times: number, from = 0) => {
  const out: string[] = [];
  for (let i = 0; i < times; i++) {
    const { add } = await s.look(shot(), from + i * 100);
    if (add) out.push(`${i + 1}: ${add.name}`);
    await settle();
  }
  return out;
};

describe('picture and words together', () => {
  it('a clear picture is enough: the text reader isn’t even started', async () => {
    const words = reader({ name: 'Opt', sure: true });
    const eyes = new Fake(known('Opt'));
    expect(await show(new Session(eyes, words), 5)).toEqual(['2: Opt']);
    expect(words.n).toBe(0);
    expect(eyes.asked.every((o) => !o.title && !o.name)).toBe(true);
  });

  it('an unclear picture brings in the words, and the card’s versions are compared', async () => {
    const eyes = new Fake(unclear());
    const words = reader({ name: 'Lightning Bolt', sure: true });
    const added = await show(new Session(eyes, words), 10);
    expect(added).toHaveLength(1);
    expect(added[0]).toMatch(/Lightning Bolt/);
    expect(words.n).toBe(1); // read once, not again and again
  });

  it('an unsure word needs a second reading, or the picture’s agreement', async () => {
    const twice = reader({ name: 'Fire', sure: false });
    expect(await show(new Session(new Fake(unclear('Opt')), twice), 12)).toHaveLength(1);
    expect(twice.n).toBe(2);
    const agrees = reader({ name: 'Opt', sure: false });
    expect(await show(new Session(new Fake(unclear('Opt')), agrees), 12)).toHaveLength(1);
    expect(agrees.n).toBe(1);
    const flicker = reader({ name: 'Fire', sure: false }, { name: 'Ice', sure: false }, null, { name: 'Fire', sure: false }, null);
    expect(await show(new Session(new Fake(unclear('Opt')), flicker), 12)).toEqual([]);
  });

  it('looks at the title again now and then, so the next unclear card isn’t taken for the same one', async () => {
    const words = reader({ name: 'Lightning Bolt', sure: true }, { name: 'Shock', sure: true });
    const added = await show(new Session(new Fake(unclear()), words), 25);
    expect(added.map((a) => a.slice(a.indexOf(' ') + 1))).toEqual(['Lightning Bolt', 'Shock']);
    expect(words.n).toBeLessThanOrEqual(3); // in 2.5 seconds
  });

  it('forgets the words when the card is gone', async () => {
    const eyes = new Fake(unclear());
    const s = new Session(eyes, reader({ name: 'Lightning Bolt', sure: true }, null));
    await show(s, 8);
    eyes.sees = NOTHING;
    await show(s, 6, 800);
    eyes.sees = unclear();
    eyes.asked = [];
    expect(await show(s, 8, 1400)).toEqual([]);
    expect(eyes.asked.some((o) => o.name)).toBe(false);
  });

  it('goes on with pictures while the words are being read, and when the text reader fails', async () => {
    const eyes = new Fake(unclear());
    let answer: (w: Words | null) => void = () => undefined;
    const s = new Session(eyes, () => new Promise((r) => (answer = r)));
    await show(s, 6);
    expect(eyes.asked.filter((o) => o.title)).toHaveLength(1);
    eyes.sees = known('Opt');
    expect(await show(s, 3, 600)).toEqual(['2: Opt']);
    answer(null);
    const broken = new Session(new Fake(unclear()), () => Promise.reject(new Error('offline')));
    expect(await show(broken, 8)).toEqual([]);
  });

  it('says what it sees: the card’s corners and how far it is', async () => {
    const s = new Session(new Fake(known('Opt')), reader(null));
    expect(await s.look(shot(), 0)).toMatchObject({ state: 'reading', name: 'Opt', card: BOX });
    expect(await s.look(shot(), 100)).toMatchObject({ state: 'same' });
    expect(await new Session(new Fake(NOTHING), reader(null)).look(shot(), 0)).toMatchObject({ state: 'none', card: null });
  });

  it('adds the same card again after forget() (the shutter button)', async () => {
    const s = new Session(new Fake(known('Opt')), reader(null));
    expect(await show(s, 4)).toHaveLength(1);
    s.forget();
    expect(await show(s, 4, 400)).toHaveLength(1);
  });
});
