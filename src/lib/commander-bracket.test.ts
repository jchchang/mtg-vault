import { describe, expect, it } from 'vitest';
import cardsJson from './__fixtures__/cards.json';
import { type BracketData, estimateBracket, gameChangerRoom } from './bracket';
import { checkCommanderDeck, commanderEligibility, copyLimit, type DeckCard, partnerPairing } from './commander';
import type { Board, ScryfallCard } from './types';

const cards = cardsJson as unknown as ScryfallCard[];
const C = (name: string): ScryfallCard => {
  const c = cards.find((x) => x.name === name || x.name.startsWith(`${name} //`));
  if (!c) throw new Error(`fixture missing: ${name}`);
  return c;
};
const dc = (name: string, qty = 1, board: Board = 'main'): DeckCard => ({ card: C(name), qty, board });

/** commander(s) + named spells + basics to fill exactly 100 */
function deck(commanders: string[], spells: string[], basic = 'Forest', extra: DeckCard[] = []): DeckCard[] {
  const list = [...commanders.map((n) => dc(n, 1, 'commander')), ...spells.map((n) => dc(n)), ...extra];
  const count = list.filter((d) => d.board !== 'side' && d.board !== 'maybe').reduce((s, d) => s + d.qty, 0);
  if (count < 100) list.push(dc(basic, 100 - count));
  return list;
}
const errors = (r: ReturnType<typeof checkCommanderDeck>) => r.issues.filter((i) => i.level === 'error').map((i) => i.code);

describe('commander eligibility (CR 903.3, Nov 2026)', () => {
  it('accepts legendary creatures, legendary Vehicles, Spacecraft with P/T and "can be your commander"', () => {
    expect(commanderEligibility(C("Atraxa, Praetors' Voice")).ok).toBe(true);
    expect(commanderEligibility(C("Esika's Chariot")).ok).toBe(true);
    expect(commanderEligibility(C('Candela, Aegis of Adagia')).ok).toBe(true);
    expect(commanderEligibility(C('Teferi, Temporal Archmage')).ok).toBe(true);
  });
  it('rejects non-legendary cards, Spacecraft without P/T and lone Backgrounds', () => {
    expect(commanderEligibility(C('Llanowar Elves'))).toMatchObject({ ok: false });
    expect(commanderEligibility(C('Deep Space 9')).reason).toMatch(/power\/toughness/);
    expect(commanderEligibility(C('Acolyte of Bahamut')).reason).toMatch(/Background/);
    expect(commanderEligibility(C('Sol Ring')).reason).toMatch(/not legendary/);
  });
});

describe('partner abilities (702.124)', () => {
  it('pairs every partner variant correctly', () => {
    expect(partnerPairing(C('Thrasios, Triton Hero'), C('Tymna the Weaver'))).toMatchObject({ ok: true, via: 'Partner' });
    expect(partnerPairing(C('Bjorna, Nightfall Alchemist'), C('Cecily, Haunted Mage'))).toMatchObject({ ok: true, via: 'Partner—friends forever' });
    expect(partnerPairing(C('Alisaie Leveilleur'), C('Alphinaud Leveilleur'))).toMatchObject({ ok: true, via: 'Partner with' });
    expect(partnerPairing(C("Abdel Adrian, Gorion's Ward"), C('Acolyte of Bahamut'))).toMatchObject({ ok: true, via: 'Choose a Background' });
    expect(partnerPairing(C('Ace, Fearless Rebel'), C('The Eleventh Doctor'))).toMatchObject({ ok: true, via: "Doctor's companion" });
  });
  it('rejects mismatched partner abilities', () => {
    expect(partnerPairing(C('Thrasios, Triton Hero'), C('Alisaie Leveilleur')).ok).toBe(false);
    expect(partnerPairing(C('Thrasios, Triton Hero'), C('Bjorna, Nightfall Alchemist')).ok).toBe(false);
    expect(partnerPairing(C("Atraxa, Praetors' Voice"), C('Thrasios, Triton Hero')).ok).toBe(false);
  });
});

describe('checkCommanderDeck', () => {
  it('accepts a legal 100-card deck', () => {
    const r = checkCommanderDeck(deck(["Atraxa, Praetors' Voice"], ['Sol Ring', 'Arcane Signet', 'Command Tower', 'Counterspell', 'Island', 'Plains']));
    expect(errors(r)).toEqual([]);
    expect(r.legal).toBe(true);
    expect(r.deckSize).toBe(100);
    expect(r.colorIdentity).toEqual(['W', 'U', 'B', 'G']);
  });

  it('flags deck size, color identity, singleton, banned and not-legal cards', () => {
    const list = deck(
      ["Atraxa, Praetors' Voice"],
      ['Lightning Bolt', 'Jeweled Lotus', 'Booster Tutor'],
      'Forest',
      [dc('Sol Ring', 2)],
    );
    list.push(dc('Swamp', 3)); // 103 cards
    const r = checkCommanderDeck(list);
    expect(errors(r).sort()).toEqual(['banned', 'color-identity', 'deck-size', 'not-legal', 'singleton']);
    expect(r.issues.find((i) => i.code === 'color-identity')?.cards).toEqual(['Lightning Bolt']);
    expect(r.issues.find((i) => i.code === 'deck-size')?.message).toMatch(/103 cards.*remove 3/);
  });

  it('allows Griselbrand again (unbanned Dec 14, 2026) but still bans Mana Crypt and Dockside', () => {
    const ok = checkCommanderDeck(deck(['Kenrith, the Returned King'], ['Griselbrand']));
    expect(errors(ok)).toEqual([]);
    const bad = checkCommanderDeck(deck(['Kenrith, the Returned King'], ['Mana Crypt', 'Dockside Extortionist']));
    expect(bad.issues.find((i) => i.code === 'banned')?.cards?.sort()).toEqual(['Dockside Extortionist', 'Mana Crypt']);
  });

  it('respects "any number" and "up to seven" cards', () => {
    expect(copyLimit(C('Relentless Rats'))).toBe(Infinity);
    expect(copyLimit(C('Seven Dwarves'))).toBe(7);
    expect(copyLimit(C('Snow-Covered Forest'))).toBe(Infinity);
    expect(copyLimit(C('Wastes'))).toBe(Infinity);
    expect(errors(checkCommanderDeck(deck(['Krenko, Mob Boss'], [], 'Mountain', [dc('Seven Dwarves', 7)])))).toEqual([]);
    expect(errors(checkCommanderDeck(deck(['Krenko, Mob Boss'], [], 'Mountain', [dc('Seven Dwarves', 8)])))).toEqual(['singleton']);
  });

  it('validates two commanders and their combined color identity', () => {
    const r = checkCommanderDeck(deck(['Thrasios, Triton Hero', 'Tymna the Weaver'], ['Counterspell', 'Plains', 'Swamp', 'Island']));
    expect(errors(r)).toEqual([]);
    expect(r.colorIdentity).toEqual(['W', 'U', 'B', 'G']);
    const bad = checkCommanderDeck(deck(["Atraxa, Praetors' Voice", 'Thrasios, Triton Hero'], []));
    expect(errors(bad)).toContain('bad-partners');
    const bg = checkCommanderDeck(deck(["Abdel Adrian, Gorion's Ward", 'Acolyte of Bahamut'], [], 'Plains'));
    expect(errors(bg)).toEqual([]);
  });

  it('accepts a legendary Vehicle commander and rejects an ineligible one', () => {
    expect(errors(checkCommanderDeck(deck(["Esika's Chariot"], [])))).toEqual([]);
    expect(errors(checkCommanderDeck(deck(['Llanowar Elves'], [])))).toEqual(['not-eligible']);
    expect(errors(checkCommanderDeck(deck([], ['Sol Ring'])))).toContain('no-commander');
  });

  it('applies Rulebreaker exemptions (Seluma: Angels of any color + any basic land)', () => {
    const ok = checkCommanderDeck(deck(['Seluma, Light of Aysen'], ['Aurelia, the Warleader', 'Archangel Avacyn', 'Island'], 'Mountain'));
    expect(errors(ok)).toEqual([]);
    expect(ok.issues.some((i) => i.code === 'rulebreaker')).toBe(true);
    const bad = checkCommanderDeck(deck(['Seluma, Light of Aysen'], ['Watery Grave', 'Counterspell'], 'Plains'));
    expect(bad.issues.find((i) => i.code === 'color-identity')?.cards?.sort()).toEqual(['Counterspell', 'Watery Grave']);
    const griz = checkCommanderDeck(deck(['Grizzlegom, Hurloon Hero'], ['Watery Grave'], 'Forest'));
    expect(errors(griz)).toEqual([]);
  });

  it('treats sideboard cards as outside the deck and checks companions', () => {
    const lurrusOk = deck(['Thrasios, Triton Hero', 'Tymna the Weaver'], ['Sol Ring'], 'Island', [dc('Lurrus of the Dream-Den', 1, 'side')]);
    // basic lands have MV 0, Sol Ring MV 1, Thrasios MV 2, Tymna MV 3 → Tymna breaks Lurrus
    const r = checkCommanderDeck(lurrusOk);
    expect(r.issues.find((i) => i.code === 'companion-rule')?.cards).toContain('Tymna the Weaver');
    const yorion = checkCommanderDeck(deck(['Thrasios, Triton Hero', 'Tymna the Weaver'], [], 'Island', [dc('Yorion, Sky Nomad', 1, 'side')]));
    expect(yorion.issues.find((i) => i.code === 'companion-rule')?.message).toMatch(/impossible in Commander/);
    const sb = checkCommanderDeck(deck(['Krenko, Mob Boss'], [], 'Mountain', [dc('Goblin Guide', 1, 'side')]));
    expect(sb.legal).toBe(true);
    expect(sb.issues.find((i) => i.code === 'sideboard')?.level).toBe('warning');
  });
});

const data: BracketData = {
  updated: 'test',
  gameChangers: [],
  mld: ['Armageddon'],
  extraTurns: ['Time Warp', 'Temporal Manipulation'],
  tutors: ['Demonic Tutor', 'Demonic Consultation'],
  combos: [["Demonic Consultation", "Thassa's Oracle", '742-1295', 'R', 'Exile your library; Win the game', '', 0]],
};
const bracketOf = (names: string[], opts = {}) =>
  estimateBracket(names.map((n) => ({ card: C(n), qty: 1 })), data, opts);

describe('estimateBracket (Dec 14, 2026 rules)', () => {
  it('no Game Changers / combos / MLD → Bracket 2 Battlecruiser', () => {
    const r = bracketOf(["Atraxa, Praetors' Voice", 'Sol Ring', 'Arcane Signet', 'Time Warp']);
    expect(r).toMatchObject({ bracket: 2, name: 'Battlecruiser', reasons: [] });
    expect(r.extraTurns.map((e) => e.name)).toEqual(['Time Warp']);
  });
  it('1–3 Game Changers (no fast mana) → Bracket 3 Clash', () => {
    const r = bracketOf(['Rhystic Study', 'Cyclonic Rift', 'Demonic Tutor', 'Sol Ring']);
    expect(r.bracket).toBe(3);
    expect(r.gameChangers.map((g) => g.category).sort()).toEqual(['advantage', 'disruption', 'tutor']);
  });
  it('any Permanent Fast Mana Game Changer → Bracket 4 High-Power (Sol Ring never counts)', () => {
    const r = bracketOf(['Mox Opal', 'Sol Ring']);
    expect(r.bracket).toBe(4);
    expect(r.fastMana).toEqual(['Mox Opal']);
  });
  it('4–6 Game Changers → 4; 7+ → 5; 4+ fast mana → 5', () => {
    expect(bracketOf(['Rhystic Study', 'Cyclonic Rift', 'Smothering Tithe', 'Demonic Tutor']).bracket).toBe(4);
    expect(bracketOf(['Rhystic Study', 'Cyclonic Rift', 'Smothering Tithe', 'Demonic Tutor', 'Griselbrand', "Thassa's Oracle", 'Mox Opal']).bracket).toBe(5);
    expect(bracketOf(['Mox Opal', 'Ancient Tomb', 'Chrome Mox', 'Mana Vault']).bracket).toBe(5);
  });
  it('mass land denial → Bracket 5 Unlimited', () => {
    expect(bracketOf(['Armageddon', 'Sol Ring'])).toMatchObject({ bracket: 5, name: 'Unlimited' });
  });
  it('two extra-turn cards → Bracket 4', () => {
    expect(bracketOf(['Time Warp', 'Temporal Manipulation']).bracket).toBe(4);
  });
  it('two-card combos → Bracket 4, unless the user marks them as not counting', () => {
    const r = bracketOf(["Thassa's Oracle", 'Demonic Consultation']);
    expect(r.bracket).toBe(4);
    expect(r.combos).toHaveLength(1);
    expect(r.reasons.some((x) => /two-card combo/.test(x.text))).toBe(true);
    const ignored = bracketOf(["Thassa's Oracle", 'Demonic Consultation'], { ignored: ['742-1295'] });
    expect(ignored.bracket).toBe(3); // still 2 Game Changers
  });
  it('checks a target bracket', () => {
    const r = bracketOf(['Rhystic Study'], { target: 2 });
    expect(r.target).toMatchObject({ bracket: 2, ok: false });
    expect(bracketOf(['Sol Ring'], { target: 1 })).toMatchObject({ bracket: 1, target: { ok: true } });
  });
});

describe('how many Game Changers a deck may have (top of the deck page)', () => {
  const room = (names: string[], opts = {}) => gameChangerRoom(bracketOf(names, opts));
  it('without a target: what its bracket allows', () => {
    expect(room(['Sol Ring'])).toEqual({ text: 'none allowed', over: false });
    expect(room(['Rhystic Study', 'Cyclonic Rift'])).toEqual({ text: 'of 3 allowed', over: false });
    expect(room(['Mox Opal'])).toEqual({ text: 'of 6 allowed', over: false });
    expect(room(['Armageddon'])).toEqual({ text: 'no limit', over: false });
  });
  it('with a target: what the target allows, and whether there are too many', () => {
    expect(room(['Sol Ring'], { target: 3 })).toEqual({ text: 'target allows 3', over: false });
    expect(room(['Rhystic Study'], { target: 2 })).toEqual({ text: 'target allows none', over: true });
    expect(room(['Rhystic Study', 'Cyclonic Rift', 'Smothering Tithe', 'Demonic Tutor'], { target: 3 })).toEqual({ text: 'target allows 3', over: true });
    expect(room(['Mox Opal'], { target: 5 })).toEqual({ text: 'no limit', over: false });
  });
});
