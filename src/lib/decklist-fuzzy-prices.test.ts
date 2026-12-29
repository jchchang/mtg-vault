import { describe, expect, it } from 'vitest';
import { deckToText, parseDecklist } from './decklist';
import { buildNameIndex, editDistance, searchNames } from './fuzzy';
import { computeTotals, formatMoney, formatPaid, PriceDB, priceFor } from './prices';
import type { Entry } from './types';

describe('parseDecklist', () => {
  it('reads ManaBox / MTG Arena sections, set codes, collector numbers and foil markers', () => {
    const d = parseDecklist(`Commander
1 Atraxa, Praetors' Voice (2X2) 190

Deck
1 Sol Ring (CMM) 410 *F*
1x Arcane Signet (CMM) 371 *E*
4 Forest
Command Tower

Sideboard
1 Lurrus of the Dream-Den (IKO) 226

Maybeboard
1 Doubling Season (A25) 158`);
    expect(d.errors).toEqual([]);
    expect(d.lines.map((l) => [l.qty, l.name, l.set, l.cn, l.finish, l.board])).toEqual([
      [1, "Atraxa, Praetors' Voice", '2x2', '190', 'nonfoil', 'commander'],
      [1, 'Sol Ring', 'cmm', '410', 'foil', 'main'],
      [1, 'Arcane Signet', 'cmm', '371', 'etched', 'main'],
      [4, 'Forest', undefined, undefined, 'nonfoil', 'main'],
      [1, 'Command Tower', undefined, undefined, 'nonfoil', 'main'],
      [1, 'Lurrus of the Dream-Den', 'iko', '226', 'nonfoil', 'side'],
      [1, 'Doubling Season', 'a25', '158', 'nonfoil', 'maybe'],
    ]);
  });

  it('reads MTGO, Moxfield and Archidekt variants', () => {
    const d = parseDecklist(`// COMMANDER
1 Krenko, Mob Boss
SB: 2 Duress
1 Fire/Ice
1x Sol Ring (cmm) 410 [Ramp] ^Have,#37d67a^
1 Lightning Bolt #burn
SIDEBOARD:
3 Pyroblast [EMA]
1 Brazen Borrower // Petty Theft`);
    expect(d.lines.map((l) => [l.qty, l.name, l.set ?? null, l.board])).toEqual([
      [1, 'Krenko, Mob Boss', null, 'commander'],
      [2, 'Duress', null, 'side'],
      [1, 'Fire // Ice', null, 'commander'],
      [1, 'Sol Ring', 'cmm', 'commander'],
      [1, 'Lightning Bolt', null, 'commander'],
      [3, 'Pyroblast', 'ema', 'side'],
      [1, 'Brazen Borrower // Petty Theft', null, 'side'],
    ]);
  });

  it('captures the deck name and skips token sections', () => {
    const d = parseDecklist('About\nName Goblin Party\n\nDeck\n1 Goblin Guide\n\nTokens\n1 Goblin\n');
    expect(d.name).toBe('Goblin Party');
    expect(d.lines.map((l) => l.name)).toEqual(['Goblin Guide']);
  });

  it('exports MTGA-style text that parses back to the same deck', () => {
    const base = { oid: '', setName: '', lang: 'en', cond: 'near_mint' as const, addedAt: 0, updatedAt: 0, l: 'd', id: '', sid: '' };
    const c = { type: '', mana: '', cmc: 0, colors: [], ci: [], rarity: 'common' };
    const entries: Entry[] = [
      { ...base, name: 'Delver of Secrets // Insectile Aberration', set: 'isd', cn: '51', finish: 'foil', qty: 1, board: 'main', c: { ...c, layout: 'transform' } },
      { ...base, name: 'Fire // Ice', set: 'mh2', cn: '290', finish: 'nonfoil', qty: 1, board: 'main', c: { ...c, layout: 'split' } },
      { ...base, name: 'Krenko, Mob Boss', set: 'ddt', cn: '52', finish: 'nonfoil', qty: 1, board: 'commander', c },
    ];
    const txt = deckToText(entries, { includeFoil: true });
    expect(txt).toBe('Commander\n1 Krenko, Mob Boss (DDT) 52\n\nDeck\n1 Delver of Secrets (ISD) 51 *F*\n1 Fire // Ice (MH2) 290\n');
    const back = parseDecklist(txt);
    expect(back.lines.map((l) => [l.name, l.set, l.cn, l.finish, l.board])).toEqual([
      ['Krenko, Mob Boss', 'ddt', '52', 'nonfoil', 'commander'],
      ['Delver of Secrets', 'isd', '51', 'foil', 'main'],
      ['Fire // Ice', 'mh2', '290', 'nonfoil', 'main'],
    ]);
  });
});

describe('fuzzy name search', () => {
  const index = buildNameIndex([
    'Lightning Bolt', 'Lightning Helix', 'Lightning Greaves', 'Chain Lightning', 'Lightning Bolt // Lightning Bolt',
    'Sol Ring', 'Solemn Simulacrum', 'Soldevi Excavations', 'Sol Talisman', "Atraxa, Praetors' Voice", 'Atraxa, Grand Unifier',
    'Jace, the Mind Sculptor', 'A-Sol Ring', 'Æther Vial', 'Counterspell', 'Mana Drain', 'Demonic Tutor', 'Vampiric Tutor',
    'Fire // Ice', 'Brazen Borrower // Petty Theft', 'Thassa\'s Oracle', 'Swords to Plowshares',
  ]);
  it('ranks exact and prefix matches first and limits to 10', () => {
    expect(searchNames(index, 'sol ring')[0]).toBe('Sol Ring');
    expect(searchNames(index, 'sol').slice(0, 2)).toEqual(['Sol Ring', 'Sol Talisman']);
    expect(searchNames(index, 'l', 10).length).toBeLessThanOrEqual(10);
  });
  it('matches words anywhere and tokens in any order', () => {
    expect(searchNames(index, 'bolt')).toContain('Lightning Bolt');
    expect(searchNames(index, 'tutor demonic')[0]).toBe('Demonic Tutor');
    expect(searchNames(index, 'ice')).toContain('Fire // Ice');
    expect(searchNames(index, 'petty theft')[0]).toBe('Brazen Borrower // Petty Theft');
  });
  it('tolerates typos, missing apostrophes and accents', () => {
    expect(searchNames(index, 'lightnig bolt')[0]).toBe('Lightning Bolt');
    expect(searchNames(index, 'counterspel')[0]).toBe('Counterspell');
    expect(searchNames(index, 'thassas oracle')[0]).toBe("Thassa's Oracle");
    expect(searchNames(index, 'aether vial')[0]).toBe('Æther Vial');
    expect(searchNames(index, 'swrods to plowshares')[0]).toBe('Swords to Plowshares');
  });
  it('hides Alchemy rebalanced names', () => {
    expect(searchNames(index, 'sol ring')).not.toContain('A-Sol Ring');
  });
  it('computes Damerau-Levenshtein distance', () => {
    expect(editDistance('bolt', 'blot')).toBe(1);
    expect(editDistance('kitten', 'sitting')).toBe(3);
  });
});

describe('prices', () => {
  // two normal rows (ids 100, 105) and one foil row (id 100), delta-encoded cents
  const db = new PriceDB({ v: 1, updated: 'u', asOf: null, n: [100, 25, 50, 31, 5, 0, 0, 1000], f: [100, 120, 200, 150] });
  it('decodes TCGplayer Low/Mid/Market by product id and finish', () => {
    expect(db.get(100, false)).toEqual({ low: 0.25, mid: 0.5, market: 0.31 });
    expect(db.get(105, false)).toEqual({ low: null, mid: null, market: 10 });
    expect(db.get(100, true)).toEqual({ low: 1.2, mid: 2, market: 1.5 });
    expect(db.get(999, false)).toBeNull();
  });
  it('falls back to Scryfall market price when TCGplayer has no row', () => {
    expect(priceFor({ tcg: 777, usd: '2.5' as unknown as number }, 'nonfoil', db)).toEqual({ low: null, mid: null, market: 2.5, source: 'scryfall' });
    expect(priceFor({ tcg: 100, usd: 9 }, 'foil', db)).toMatchObject({ low: 1.2, market: 1.5, source: 'tcgplayer' });
    expect(priceFor({ tcg: 100, tcgE: 555, usdE: 4 }, 'etched', db)).toMatchObject({ low: 1.2, source: 'tcgplayer' });
  });
  it('totals market and low, skipping proxies', () => {
    const mk = (over: Partial<Entry>): Entry => ({
      id: '', l: '', sid: '', oid: Math.random().toString(), name: 'x', set: '', setName: '', cn: '', lang: 'en', finish: 'nonfoil', qty: 1,
      board: 'main', cond: 'near_mint', addedAt: 0, updatedAt: 0, c: { type: '', mana: '', cmc: 0, colors: [], ci: [], rarity: 'c', tcg: 100 }, ...over,
    });
    const t = computeTotals([mk({ qty: 4 }), mk({ finish: 'foil' }), mk({ proxy: true, qty: 10 }), mk({ c: { type: '', mana: '', cmc: 0, colors: [], ci: [], rarity: 'c', tcg: 105 } })], db);
    expect(t.cards).toBe(16);
    expect(t.proxies).toBe(10);
    expect(t.market).toBeCloseTo(4 * 0.31 + 1.5 + 10, 5);
    expect(t.low).toBeCloseTo(4 * 0.25 + 1.2 + 10, 5);
    expect(t.lowFallbacks).toBe(1);
  });
  it('keeps purchase prices per currency instead of summing EUR into USD', () => {
    const mk = (over: Partial<Entry>): Entry => ({
      id: '', l: '', sid: '', oid: Math.random().toString(), name: 'x', set: '', setName: '', cn: '', lang: 'en', finish: 'nonfoil', qty: 1,
      board: 'main', cond: 'near_mint', addedAt: 0, updatedAt: 0, c: { type: '', mana: '', cmc: 0, colors: [], ci: [], rarity: 'c', tcg: 100 }, ...over,
    });
    const t = computeTotals([
      mk({ price: 0.53, cur: 'EUR' }),
      mk({ price: 0.21, cur: 'eur', qty: 3 }),
      mk({ price: 2, cur: 'USD' }),
      mk({ price: 1, cur: null }), // no currency → USD (ManaBox default)
      mk({ price: 50, cur: 'USD', proxy: true }), // proxies never count
    ], db);
    expect(Object.keys(t.paid).sort()).toEqual(['EUR', 'USD']);
    expect(t.paid.EUR).toBeCloseTo(1.16, 5);
    expect(t.paid.USD).toBeCloseTo(3, 5);
    expect(formatPaid(t.paid)).toBe('$3.00 + €1.16');
    expect(formatPaid({ EUR: 1.16 })).toBe('€1.16');
    expect(formatPaid({})).toBeNull();
    expect(formatMoney(1, 'EURO')).toBe('1.00 EURO');
  });
});
