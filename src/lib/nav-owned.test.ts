import { describe, expect, it } from 'vitest';
import { fixListRoutes, fromPath, type NavState, nextNav, paneKey, pathOf, tabRootState, visiblePaneKey } from './nav';
import { badgeText, infoForName, ownedIndex, placesSummary } from './owned';
import { isStale, priceAsOf } from './pricing';
import type { CardList, Entry } from './types';

const listTab = (id: string) => (id.startsWith('deck') ? 'decks' : id.startsWith('bind') ? 'collection' : null);
const start: NavState = { active: 'search', stacks: { search: ['search'] }, overlay: null };

describe('tab stacks', () => {
  it('opens card pages in the current tab and keeps the other tabs as they were', () => {
    let n = nextNav(start, 'card/abc', false, listTab);
    expect(n.stacks.search).toEqual(['search', 'card/abc']);
    n = nextNav(n, 'decks', false, listTab);
    n = nextNav(n, 'list/deck1', false, listTab);
    expect(n.active).toBe('decks');
    expect(n.stacks.decks).toEqual(['decks', 'list/deck1']);
    expect(n.stacks.search).toEqual(['search', 'card/abc']); // Search still shows the card
    n = nextNav(n, 'card/xyz', false, listTab); // a card opened from the deck stays in Decks
    expect(n.stacks.decks).toEqual(['decks', 'list/deck1', 'card/xyz']);
  });
  it('opens a deck from another tab in the Decks tab, on top of its first screen', () => {
    const n = nextNav(nextNav(start, 'card/abc', false, listTab), 'list/deck1', false, listTab);
    expect(n.active).toBe('decks');
    expect(n.stacks.decks).toEqual(['decks', 'list/deck1']);
  });
  it('a tab root resets that tab; replace swaps the top screen', () => {
    let n = nextNav(start, 'card/abc', false, listTab);
    n = nextNav(n, 'card/def', true, listTab); // switching printing on the card page
    expect(n.stacks.search).toEqual(['search', 'card/def']);
    expect(paneKey('search', 1, 'card/abc')).toBe(paneKey('search', 1, 'card/def')); // same screen, kept mounted
    n = nextNav(n, 'search?q=bolt&m=name', true, listTab);
    expect(n.stacks.search).toEqual(['search?q=bolt&m=name']);
    expect(paneKey('search', 0, 'search?q=bolt')).toBe(paneKey('search', 0, 'search'));
  });
  it('full-screen pages sit over the tabs', () => {
    const n = nextNav(start, 'life', false, listTab);
    expect(n.overlay).toBe('life');
    expect(pathOf(n)).toBe('life');
    expect(visiblePaneKey(n)).toBe('overlay:life');
    expect(nextNav(n, 'collection', true, listTab)).toMatchObject({ overlay: null, active: 'collection' });
  });
  it('links open with the tab underneath, so Back works', () => {
    expect(fromPath('list/bind1', undefined, listTab)).toMatchObject({ active: 'collection', stacks: { collection: ['collection', 'list/bind1'] } });
    expect(fromPath('card/abc')).toMatchObject({ active: 'search', stacks: { search: ['search', 'card/abc'] } });
    expect(fromPath('life')).toMatchObject({ active: 'decks', stacks: { decks: ['decks'] }, overlay: 'life' });
    expect(fromPath('')).toMatchObject({ active: 'search', stacks: { search: ['search'] } });
  });
  it('tabRootState: a card opened from the Scan tab covers the camera view; another tab or a full-screen page is away', () => {
    let n: NavState = { active: 'scan', stacks: { scan: ['scan'] }, overlay: null };
    expect(tabRootState(n, 'scan')).toBe('showing');
    n = nextNav(n, 'card/abc?scan=name', false, listTab);
    expect(n.stacks.scan).toEqual(['scan', 'card/abc?scan=name']);
    expect(tabRootState(n, 'scan')).toBe('covered');
    expect(tabRootState(nextNav(n, 'card/def', true, listTab), 'scan')).toBe('covered'); // another printing picked
    expect(tabRootState(nextNav(n, 'search', false, listTab), 'scan')).toBe('away');
    expect(tabRootState(nextNav(n, 'login', false, listTab), 'scan')).toBe('away');
    expect(tabRootState(nextNav(n, 'list/deck1', false, listTab), 'scan')).toBe('away'); // a deck from "Already have it?"
    expect(tabRootState({ active: 'scan', stacks: {}, overlay: null }, 'scan')).toBe('showing');
  });
  it('closes a deck deleted elsewhere and moves a deck opened before lists loaded', () => {
    const n: NavState = { active: 'decks', stacks: { decks: ['decks', 'list/deckGone', 'card/x'], collection: ['collection', 'list/deck2'] }, overlay: null };
    const r = fixListRoutes(n, new Map([['deck2', 'deck' as const]]));
    expect(r.closed).toEqual(['deckGone']);
    expect(r.nav!.stacks.decks).toEqual(['decks', 'list/deck2']);
    expect(r.nav!.stacks.collection).toEqual(['collection']);
    expect(fixListRoutes(r.nav!, new Map([['deck2', 'deck' as const]])).nav).toBeNull();
  });
});

describe('already have it?', () => {
  const lists: CardList[] = [
    { id: 'b1', name: 'My Binder', type: 'binder', createdAt: 0, updatedAt: 0 },
    { id: 'd1', name: 'Atraxa', type: 'deck', createdAt: 0, updatedAt: 0 },
    { id: 'w1', name: 'Wishlist', type: 'list', createdAt: 0, updatedAt: 0 },
  ];
  const e = (l: string, sid: string, qty: number, name = 'Sol Ring', oid = 'o-sol'): Entry =>
    ({ id: `${l}${sid}`, l, sid, oid, name, set: '', setName: '', cn: '', lang: 'en', finish: 'nonfoil', qty, board: 'main', cond: 'near_mint', addedAt: 0, updatedAt: 0, c: { type: '', mana: '', cmc: 0, colors: [], ci: [], rarity: 'c' } }) as Entry;
  const entries = [e('w1', 'p1', 1), e('b1', 'p1', 2), e('b1', 'p2', 1), e('d1', 'p3', 1), e('d1', 'f1', 1, 'Fire // Ice', 'o-fire')];
  const idx = ownedIndex(entries, lists);

  it('counts owned copies (binders) and every place, binders first', () => {
    const sol = idx.byOracle.get('o-sol')!;
    expect(sol.owned).toBe(3);
    expect(sol.total).toBe(5);
    expect(sol.places.map((p) => `${p.list.name} ${p.qty}`)).toEqual(['My Binder 3', 'Atraxa 1', 'Wishlist 1']);
    expect(sol.bySid.get('p1')).toBe(3);
    expect(sol.ownedBySid.get('p1')).toBe(2);
    expect(placesSummary(sol)).toBe('1 binder · 1 deck · 1 list');
    expect(badgeText(sol)).toBe('Own 3');
  });
  it('finds cards by name, including the front face of split/double-faced cards', () => {
    expect(infoForName(idx, 'sol ring')?.total).toBe(5);
    expect(infoForName(idx, 'Fire')?.places[0].list.name).toBe('Atraxa');
    expect(badgeText(infoForName(idx, 'Fire // Ice'))).toBe('In 1 deck');
    expect(infoForName(idx, 'Lightning Bolt')).toBeNull();
  });
  it('is cached until entries or lists change', () => {
    expect(ownedIndex(entries, lists)).toBe(idx);
    expect(ownedIndex([...entries], lists)).not.toBe(idx);
  });
});

describe('prices as of', () => {
  const meta = {
    prices: { updated: '2026-12-30T00:28:35.037Z', asOf: '2026-12-29T20:00:08.000Z', count: { normal: 1, foil: 1 } },
    stores: { updated: '2026-12-30T00:28:42.673Z', fresh: true, ck: { asOf: '2026-12-29 16:11:36', count: 1 }, cm: { asOf: null, count: 1 } },
  };
  it('uses the publish time of the chosen price source (Safari-safe ISO)', () => {
    expect(priceAsOf(meta, 'tcg_market')).toBe('2026-12-29T20:00:08.000Z');
    expect(priceAsOf(meta, 'ck')).toBe('2026-12-29T16:11:36Z');
    expect(Number.isFinite(Date.parse(priceAsOf(meta, 'ck')!))).toBe(true);
    expect(priceAsOf(meta, 'cm')).toBe('2026-12-30T00:28:42.673Z'); // no Cardmarket time: when the file was built
    expect(priceAsOf(null, 'ck')).toBeNull();
  });
  it('is stale after 2 days without a refresh', () => {
    const now = Date.parse('2026-12-31T19:00:00Z');
    expect(isStale('2026-12-29T20:00:08.000Z', now)).toBe(false);
    expect(isStale('2026-12-29T18:00:00.000Z', now)).toBe(true);
    expect(isStale(null, now)).toBe(false);
  });
});

describe('a list created a moment ago (not in the lists yet)', () => {
  it('opens in the tab it was created from and leaves the other tabs alone', () => {
    const n: NavState = { active: 'decks', stacks: { decks: ['decks'], collection: ['collection', 'list/bind1'] }, overlay: null };
    const next = nextNav(n, 'list/newDeck', false, () => null);
    expect(next.active).toBe('decks');
    expect(next.stacks.decks).toEqual(['decks', 'list/newDeck']);
    expect(next.stacks.collection).toEqual(['collection', 'list/bind1']); // the binder you had open is still there
  });
});
