import { describe, expect, it } from 'vitest';
import * as pipeline from '../../scripts/lib/stores.mjs';
import cardsJson from './__fixtures__/cards.json';
import { type BracketData, bracketForEntries, bracketImpact, deckCardBadges, badgesFor, impactText } from './bracket';
import { PriceDB } from './prices';
import { formatIn, Pricing, totalsFor } from './pricing';
import { cardKingdomUrl, cardmarketUrl, ckSlug, dragonShieldUrl, goldfishUrl, scryfallUrl, StoreDB, type StoreFile, tcgplayerUrl } from './stores';
import type { Entry, ScryfallCard } from './types';

const cards = cardsJson as unknown as ScryfallCard[];
const card = (name: string) => cards.find((c) => c.name === name)!;

describe('Card Kingdom slug (pipeline and app must agree)', () => {
  it.each(["Atraxa, Praetors' Voice", 'Lim-Dûl the Necromancer', 'Fire // Ice', 'Borrowing 100,000 Arrows', 'Goblin S.W.A.T. Team', "Urza's Saga"])('%s', (name) => {
    expect(ckSlug(name)).toBe(pipeline.ckSlug(name));
  });
  it('matches Card Kingdom URLs', () => {
    expect(ckSlug("Atraxa, Praetors' Voice")).toBe('atraxa-praetors-voice');
    expect(ckSlug('Lim-Dûl the Necromancer')).toBe('lim-dul-the-necromancer');
  });
});

describe('Bank of Taiwan rates', () => {
  it('uses the mid of the spot buy/sell quotes, relative to USD', () => {
    const csv =
      '\uFEFF幣別,匯率,現金,即期,遠期10天,遠期30天,遠期60天,遠期90天,遠期120天,遠期150天,遠期180天,匯率,現金,即期\n' +
      'USD,本行買入,32.63000,32.95500,32.96500,32.91500,32.84100,32.75200,32.66600,32.58500,32.49600,本行賣出,33.30000,33.10500,33.07000\n' +
      'EUR,本行買入,34.10000,34.80000,34.90000,34.80000,34.70000,34.60000,34.50000,34.40000,34.30000,本行賣出,35.60000,35.20000,35.30000\n';
    const r = pipeline.parseBotRates(csv);
    expect(r.USD).toBe(1);
    expect(r.TWD).toBeCloseTo(33.03, 2);
    expect(r.EUR).toBeCloseTo(33.03 / 35.0, 4);
  });
  it('rejects a bot-check page instead of guessing', () => {
    expect(() => pipeline.parseBotRates('<!DOCTYPE html><title>Challenge Validation</title>')).toThrow(/USD/);
  });
});

/** A stores.json built by the real pipeline helpers from a few Card Kingdom-style rows. */
function buildFile(): StoreFile {
  const { rows } = pipeline.buildStoreTable({
    cards: [
      { id: 'sid-bolt', name: 'Lightning Bolt', tcgplayer_id: 32656, prices: { eur: '1.32', eur_foil: '5.73' } },
      { id: 'sid-atraxa', name: "Atraxa, Praetors' Voice", tcgplayer_id: 214833, prices: { eur: '9.00', eur_foil: null } },
      { id: 'sid-ring', name: 'Sol Ring', tcgplayer_id: 100, prices: {} },
    ],
    ckRows: [
      { scryfall_id: 'sid-bolt', is_foil: 'false', price_retail: '1.99', url: 'mtg/magic-2010/lightning-bolt' },
      { scryfall_id: 'sid-bolt', is_foil: 'true', price_retail: '14.99', url: 'mtg/magic-2010/lightning-bolt-foil' },
      { scryfall_id: 'sid-atraxa', is_foil: 'false', price_retail: '12.99', url: 'mtg/double-masters/atraxa-praetors-voice' },
      // reprint bin mapped to the original printing: the original edition wins even though it costs more
      { scryfall_id: 'sid-ring', is_foil: 'false', price_retail: '0.50', url: 'mtg/mystery-booster-the-list/sol-ring-cmm' },
      { scryfall_id: 'sid-ring', is_foil: 'false', price_retail: '2.49', url: 'mtg/commander-masters/sol-ring' },
      { scryfall_id: 'unknown', is_foil: 'false', price_retail: '1.00', url: 'mtg/x/y' },
    ],
  });
  return { v: 1, updated: 'u', ck: { source: '', asOf: null, count: 0 }, cm: { source: '', asOf: null, count: 0 }, ...pipeline.encodeStoreTable(rows) };
}

describe('stores.json round trip', () => {
  const db = new StoreDB(buildFile());
  it('decodes Card Kingdom and Cardmarket prices by TCGplayer product id', () => {
    expect(db.get(32656)).toMatchObject({ ckN: 1.99, ckF: 14.99, cmN: 1.32, cmF: 5.73 });
    expect(db.get(214833)).toMatchObject({ ckN: 12.99, ckF: null, cmN: 9, cmF: null });
    expect(db.get(999)).toBeNull();
  });
  it('rebuilds exact Card Kingdom product URLs', () => {
    expect(db.ckUrl(db.get(32656), 'Lightning Bolt', false)).toBe('https://www.cardkingdom.com/mtg/magic-2010/lightning-bolt');
    expect(db.ckUrl(db.get(32656), 'Lightning Bolt', true)).toBe('https://www.cardkingdom.com/mtg/magic-2010/lightning-bolt-foil');
    expect(db.ckUrl(db.get(100), 'Sol Ring', false)).toBe('https://www.cardkingdom.com/mtg/commander-masters/sol-ring');
    expect(db.ckUrl(db.get(214833), "Atraxa, Praetors' Voice", true)).toBeNull();
  });
});

describe('store links', () => {
  const bolt = { name: 'Lightning Bolt', set: 'm10', set_name: 'Magic 2010', set_type: 'core', collector_number: '146', tcgplayer_id: 32656, cardmarket_id: 21192 } as ScryfallCard;
  it('open the exact printing', () => {
    expect(tcgplayerUrl(bolt, 'nonfoil')).toBe('https://www.tcgplayer.com/product/32656?Printing=Normal');
    expect(tcgplayerUrl(bolt, 'foil')).toBe('https://www.tcgplayer.com/product/32656?Printing=Foil');
    expect(cardmarketUrl(bolt)).toBe('https://www.cardmarket.com/en/Magic/Products?idProduct=21192');
    expect(goldfishUrl(bolt, 'nonfoil')).toBe('https://www.mtggoldfish.com/price/Magic+2010/Lightning+Bolt');
    expect(goldfishUrl(bolt, 'foil')).toBe('https://www.mtggoldfish.com/price/Magic+2010:Foil/Lightning+Bolt');
    expect(dragonShieldUrl(bolt)).toBe('https://mtg.dragonshield.com/card/m10_146_LightningBolt');
    expect(cardKingdomUrl(bolt, 'nonfoil', new StoreDB(buildFile()))).toBe('https://www.cardkingdom.com/mtg/magic-2010/lightning-bolt');
  });
  it('fall back to searches when the exact page is unknown', () => {
    const sld = { ...bolt, name: "Atraxa, Praetors' Voice", set: 'sld', set_name: 'Secret Lair Drop', set_type: 'box', collector_number: '1', tcgplayer_id: undefined, cardmarket_id: undefined };
    expect(goldfishUrl(sld, 'nonfoil')).toBe('https://www.mtggoldfish.com/q?query_string=Atraxa%2C%20Praetors\'%20Voice');
    expect(tcgplayerUrl(sld, 'nonfoil')).toMatch(/^https:\/\/www\.tcgplayer\.com\/search\/magic\/product\?q=Atraxa/);
    expect(cardKingdomUrl(sld, 'nonfoil', null)).toMatch(/^https:\/\/www\.cardkingdom\.com\/catalog\/search\?/);
    expect(dragonShieldUrl(sld)).toBe('https://mtg.dragonshield.com/card/sld_1_AtraxaPraetorsVoice');
    expect(goldfishUrl({ ...bolt, set_name: "Commander Legends: Battle for Baldur's Gate" }, 'nonfoil')).toBe('https://www.mtggoldfish.com/price/Commander+Legends+Battle+for+Baldurs+Gate/Lightning+Bolt');
  });
  it('Scryfall link goes to the printing', () => {
    expect(scryfallUrl({ set: 'm10', collector_number: '146' })).toBe('https://scryfall.com/card/m10/146');
    expect(scryfallUrl({ set: 'sld', collector_number: '1074★' })).toBe('https://scryfall.com/card/sld/1074%E2%98%85');
  });
});

describe('reference prices and currency', () => {
  const priceDb = new PriceDB({ v: 1, updated: 'u', asOf: null, n: [32656, 75, 150, 140, 214833 - 32656, 0, 0, 2000], f: [32656, 900, 1300, 1202] });
  const storeDb = new StoreDB(buildFile());
  const fx = { USD: 1, TWD: 33, EUR: 0.9 };
  const snap = { tcg: 32656, eur: 1.32 };
  it('picks the selected source and converts to the display currency', () => {
    const p = new Pricing('ck', 'tcg_low', 'TWD', priceDb, storeDb, fx);
    expect(p.value(snap, 'nonfoil')).toBeCloseTo(1.99 * 33, 5);
    expect(p.value(snap, 'foil', 'tcg_low')).toBeCloseTo(9 * 33, 5);
    expect(p.fmt(p.value(snap, 'nonfoil'))).toBe('NT$66');
    const eur = new Pricing('cm', null, 'USD', priceDb, storeDb, fx);
    expect(eur.value(snap, 'nonfoil')).toBeCloseTo(1.32 / 0.9, 5);
    expect(new Pricing('tcg_market', null, 'EUR', priceDb, storeDb, fx).fmt(1.4 * 0.9)).toBe('€1.26');
  });
  it('flags TCGplayer fallbacks and missing store prices', () => {
    const p = new Pricing('tcg_low', 'ck', 'USD', priceDb, storeDb, fx);
    expect(p.raw({ tcg: 214833 }, 'nonfoil', 'tcg_low')).toEqual({ v: 20, fallback: true }); // no Low → Market
    expect(p.raw({ tcg: 214833 }, 'foil', 'ck')).toEqual({ v: null, fallback: false });
  });
  it('totals the main and second price in the display currency', () => {
    const e = (over: Partial<Entry>): Entry => ({ id: '', l: '', sid: '', oid: Math.random().toString(), name: 'x', set: '', setName: '', cn: '', lang: 'en', finish: 'nonfoil', qty: 1, board: 'main', cond: 'near_mint', addedAt: 0, updatedAt: 0, c: { type: '', mana: '', cmc: 0, colors: [], ci: [], rarity: 'c', tcg: 32656 }, ...over });
    const t = totalsFor([e({ qty: 2 }), e({ finish: 'foil' }), e({ proxy: true, qty: 9 })], new Pricing('ck', 'tcg_market', 'TWD', priceDb, storeDb, fx));
    expect(t.main).toBeCloseTo((2 * 1.99 + 14.99) * 33, 5);
    expect(t.second).toBeCloseTo((2 * 1.4 + 12.02) * 33, 5);
    expect(t.market).toBeCloseTo(2 * 1.4 + 12.02, 5); // TCG Market USD kept for value history
  });
  it('shows "…" (not 0) for Card Kingdom / Cardmarket totals while their prices are still loading', () => {
    const loading = new Pricing('ck', 'tcg_low', 'TWD', priceDb, null, fx);
    expect(loading.pending()).toBe(true);
    expect(loading.fmtOf(0)).toBe('…');
    expect(loading.fmtOf(5 * 33, 'tcg_low')).toBe('NT$165'); // TCGplayer prices are already there
    expect(new Pricing('cm', null, 'USD', priceDb, null, fx).fmtOf(1.5)).toBe('…');
    const loaded = new Pricing('ck', 'tcg_low', 'TWD', priceDb, storeDb, fx);
    expect(loaded.pending()).toBe(false);
    expect(loaded.fmtOf(0)).toBe('NT$0');
    expect(new Pricing('tcg_market', null, 'USD', priceDb, null, fx).fmtOf(1.4)).toBe('$1.40');
  });
  it('formats each currency', () => {
    expect(formatIn(1234.5, 'USD')).toBe('$1,234.50');
    expect(formatIn(40742.4, 'TWD')).toBe('NT$40,742');
    expect(formatIn(123456, 'TWD', { compact: true })).toBe('NT$123k');
    expect(formatIn(12345, 'EUR', { compact: true })).toBe('€12.3k');
  });
});

describe('live bracket while building', () => {
  const data: BracketData = {
    updated: 'u',
    gameChangers: [{ n: 'Mana Vault', c: 'fastmana' }, { n: 'Demonic Tutor', c: 'tutor' }],
    mld: ['Armageddon'],
    extraTurns: ['Time Warp'],
    tutors: [],
    combos: [["Thassa's Oracle", 'Demonic Consultation', '1', '', 'Win the game', '', 0]],
  };
  const deck = [
    { name: "Atraxa, Praetors' Voice", qty: 1, board: 'commander' },
    { name: 'Sol Ring', qty: 1, board: 'main' },
    { name: 'Forest', qty: 98, board: 'main' },
  ];
  it('estimates from entries without fetching cards', () => {
    expect(bracketForEntries(deck, data).bracket).toBe(2);
    expect(bracketForEntries([...deck, { name: 'Demonic Tutor', qty: 1, board: 'main' }], data).bracket).toBe(3);
    expect(bracketForEntries([...deck, { name: 'Mana Vault', qty: 1, board: 'maybe' }], data).bracket).toBe(2); // maybeboard ignored
  });
  it('explains what a card would do to the bracket', () => {
    const vault = bracketImpact(deck, 'Mana Vault', data, { target: 3 });
    expect(vault).toMatchObject({ before: 2, after: 4 });
    expect(impactText(vault)).toBe('Game Changer (Permanent Fast Mana) → Bracket 4 High-Power (was 2) — above your target Bracket 3');
    const oracle = bracketImpact([...deck, { name: 'Demonic Consultation', qty: 1, board: 'main' }], "Thassa's Oracle", data);
    expect(impactText(oracle)).toBe('Two-card combo with Demonic Consultation → Bracket 4 High-Power (was 2)');
    expect(impactText(bracketImpact(deck, 'Llanowar Elves', data))).toBe('');
  });
  it('badges the cards that push the bracket', () => {
    const r = bracketForEntries([...deck, { name: 'Mana Vault', qty: 1, board: 'main' }, { name: 'Armageddon', qty: 1, board: 'main' }], data);
    const b = deckCardBadges(r);
    expect(badgesFor(b, 'Mana Vault')).toEqual(['Fast mana']);
    expect(badgesFor(b, 'Armageddon')).toEqual(['MLD']);
    expect(badgesFor(b, 'Sol Ring')).toEqual([]);
  });
});

// fixtures sanity: the real Scryfall objects carry the ids the links need
it('fixture cards carry TCGplayer and Cardmarket ids', () => {
  expect(card("Atraxa, Praetors' Voice").tcgplayer_id).toBeGreaterThan(0);
  expect(card("Atraxa, Praetors' Voice").cardmarket_id).toBeGreaterThan(0);
});
