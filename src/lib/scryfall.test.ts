import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { getPrints, laneOf, PAUSE_MS, RateLimitError, sf } from './scryfall';

// no IndexedDB in tests: load straight through, and record what would be cached
const idbSet = vi.hoisted(() => vi.fn(async (_key: string, _value: unknown) => undefined));
vi.mock('./idb', () => ({
  cached: async (_key: string, _maxAgeMs: number, load: () => Promise<unknown>) => load(),
  idbGet: async () => undefined,
  idbSet,
}));

describe('Scryfall rate limits (scryfall.com/docs/api/rate-limits)', () => {
  it('laneOf: search / named / random / collection are the 2-per-second endpoints', () => {
    expect(laneOf('https://api.scryfall.com/cards/search?q=sol')).toBe('search');
    expect(laneOf('/cards/named?exact=Sol%20Ring')).toBe('named');
    expect(laneOf('/cards/collection')).toBe('collection');
    expect(laneOf('/cards/random')).toBe('random');
    expect(laneOf('/cards/4cbc6901-6a4a-4d0a-83ea-7eefa3b35021')).toBeNull();
    expect(laneOf('/cards/autocomplete?q=sol')).toBeNull();
    expect(laneOf('/sets')).toBeNull();
    expect(laneOf('/cards/searchable')).toBeNull();
  });

  describe('scheduling', () => {
    const calls: { url: string; t: number }[] = [];
    let status = 200;
    beforeEach(() => {
      vi.useFakeTimers({ now: 1_000_000 });
      calls.length = 0;
      status = 200;
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          calls.push({ url, t: Date.now() });
          return new Response(JSON.stringify({ object: 'card', name: 'x' }), { status, headers: { 'Content-Type': 'application/json' } });
        }),
      );
    });
    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllGlobals();
    });

    const settle = async (p: Promise<unknown>[]) => {
      const all = Promise.allSettled(p);
      await vi.runAllTimersAsync();
      return all;
    };

    it('spaces card-data lookups (named, search, collection) 500 ms apart and other requests 100 ms apart', async () => {
      await settle([sf('/cards/named?exact=A'), sf('/cards/named?exact=B'), sf('/cards/abc'), sf('/cards/search?q=c'), sf('/cards/collection')]);
      const t = (i: number) => calls[i].t - calls[0].t;
      expect(calls.map((c) => c.url.replace('https://api.scryfall.com', ''))).toEqual(['/cards/named?exact=A', '/cards/named?exact=B', '/cards/abc', '/cards/search?q=c', '/cards/collection']);
      expect(t(1)).toBeGreaterThanOrEqual(500); // named after named
      expect(t(2) - t(1)).toBeGreaterThanOrEqual(100); // any request after any request
      expect(t(2) - t(1)).toBeLessThan(500); // a card by id does not wait for the card-data lane
      expect(t(3) - t(1)).toBeGreaterThanOrEqual(500); // search shares the lane with named
      expect(t(4) - t(3)).toBeGreaterThanOrEqual(500); // and collection too
    });

    it('a 429 pauses every request for 30 s instead of retrying', async () => {
      status = 429;
      const [first] = await settle([sf('/cards/named?exact=A')]);
      expect(first.status).toBe('rejected');
      expect((first as PromiseRejectedResult).reason).toBeInstanceOf(RateLimitError);
      status = 200;
      const n = calls.length;
      const [during] = await settle([sf('/cards/abc')]);
      expect((during as PromiseRejectedResult).reason).toBeInstanceOf(RateLimitError);
      expect(calls.length).toBe(n); // nothing was sent while paused
      vi.advanceTimersByTime(PAUSE_MS);
      const [after] = await settle([sf('/cards/abc')]);
      expect(after.status).toBe('fulfilled');
      expect(calls.length).toBe(n + 1);
    });
  });
});

describe('getPrints: printings the scanner looked up by name', () => {
  let data: { id: string; oracle_id: string; name: string }[] = [];
  beforeEach(() => {
    // (later than the 30 s pause of the test above, which shares the module's clock state)
    vi.useFakeTimers({ now: 10_000_000 });
    idbSet.mockClear();
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ object: 'list', data, has_more: false }), { status: 200, headers: { 'Content-Type': 'application/json' } })));
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  const load = async (card: { name: string; oracle_id?: string }) => {
    const p = getPrints({ name: card.name, oracle_id: card.oracle_id });
    await vi.runAllTimersAsync();
    return p;
  };
  const keys = () => idbSet.mock.calls.map((c) => c[0]);

  it('are also filed under the card id, where the card page looks (no second search)', async () => {
    data = [{ id: 'a', oracle_id: 'o1', name: 'Sol Ring' }, { id: 'b', oracle_id: 'o1', name: 'Sol Ring' }];
    expect((await load({ name: 'Sol Ring' })).map((c) => c.id)).toEqual(['a', 'b']);
    expect(keys()).toEqual(['sf:prints:o1']);
    expect(idbSet.mock.calls[0][1]).toHaveLength(2);
  });

  it('not when one name belongs to different cards, nor when looked up by id already', async () => {
    data = [{ id: 'a', oracle_id: 'o1', name: 'Everythingamajig' }, { id: 'b', oracle_id: 'o2', name: 'Everythingamajig' }];
    await load({ name: 'Everythingamajig' });
    data = [{ id: 'c', oracle_id: 'o3', name: 'Fog' }];
    await load({ name: 'Fog', oracle_id: 'o3' });
    expect(keys()).toEqual([]);
  });
});
