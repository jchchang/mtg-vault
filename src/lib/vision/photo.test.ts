import { describe, expect, it } from 'vitest';
import { type PhotoTurn, readPhoto } from './photo';
import type { CardRead, ReadOptions } from './read';
import type { Shot } from './scanner';

const NOTHING: CardRead = { sure: 0.02, card: null, best: null, by: null, versions: [], finish: null, printed: null };
const known = (name: string, by: CardRead['by'], sim = 0.9): CardRead => ({ ...NOTHING, sure: 1, card: [0, 0, 1, 0, 1, 1, 0, 1], best: { look: 1, name, sim, gap: 0.3 }, by });
/** a scanner that gives these answers by how far the photo is turned */
const scanner = (answers: Partial<Record<PhotoTurn, CardRead>>) => {
  const asked: string[] = [];
  return {
    asked,
    read(p: Shot, o: ReadOptions = {}): Promise<CardRead> {
      const turn = p.w as PhotoTurn;
      asked.push(`${turn}${o.name ? ` ${o.name}` : ''}`);
      const r = answers[turn] ?? NOTHING;
      return Promise.resolve({ ...(o.name && r.card && !r.by ? known(o.name, 'words') : r), ...(o.title && r.card && { title: Uint8Array.of(turn) }) });
    },
  };
};
const shot = (turn: PhotoTurn): Shot => ({ w: turn, h: 1, px: new ArrayBuffer(4) });
const nothing = () => Promise.resolve(null);

describe('reading a photo of a card', () => {
  it('an upright photo is read once', async () => {
    const s = scanner({ 0: known('Opt', 'picture') });
    expect((await readPhoto(s, shot, false, nothing))?.name).toBe('Opt');
    expect(s.asked).toEqual(['0']);
  });

  it('a wide photo may lie on its side: the clearest way round counts', async () => {
    const s = scanner({ 0: known('Fog', null, 0.3), 3: known('Opt', 'picture') });
    expect((await readPhoto(s, shot, true, nothing))?.name).toBe('Opt');
    expect(s.asked).toEqual(['0', '1', '3']);
  });

  it('an unclear picture: the title decides, tried on the best way round first', async () => {
    const s = scanner({ 0: known('Fog', null, 0.2), 1: known('Fog', null, 0.5) });
    const seen: number[] = [];
    const found = await readPhoto(s, shot, true, (strip) => {
      seen.push(strip[0]);
      return Promise.resolve(strip[0] === 1 ? { name: 'Shock', sure: false } : null);
    });
    expect(found?.name).toBe('Shock');
    expect(seen).toEqual([1]);
    expect(s.asked.at(-1)).toBe('1 Shock');
  });

  it('no card, or one it can’t make out: null', async () => {
    expect(await readPhoto(scanner({}), shot, true, nothing)).toBeNull();
    expect(await readPhoto(scanner({ 0: known('Fog', null) }), shot, false, nothing)).toBeNull();
  });
});
