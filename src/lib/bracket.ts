/**
 * Commander Brackets (beta) — estimator implementing the December 14, 2026 update:
 *
 *  1 Exhibition    no Game Changers · no two-card combos · no mass land denial · ≤1 extra turn   (~9 turns)
 *  2 Battlecruiser no Game Changers · no two-card combos · no mass land denial · ≤1 extra turn   (~8 turns)
 *  3 Clash         ≤3 Game Changers, none Permanent Fast Mana · no two-card combos · no MLD · ≤1 extra turn (~7)
 *  4 High-Power    ≤6 Game Changers, ≤3 Permanent Fast Mana · no mass land denial               (~5 turns)
 *  5 Unlimited     no restrictions (includes cEDH)
 *
 * Tutors are no longer restricted (removed Oct 21, 2025). Sol Ring is never a Game Changer.
 * The estimate is the lowest bracket whose deck-building restrictions the list satisfies.
 */
import { frontFace } from './commander';
import { nameKey } from './normalize';
import type { ScryfallCard } from './types';

export type ComboRow = [string, string, string, string, string, string, number[] | 0];

export interface BracketData {
  updated: string;
  gameChangers: { n: string; c: string }[];
  mld: string[];
  extraTurns: string[];
  tutors: string[];
  combos: ComboRow[];
}

/** `gameChangers`: how many a deck may have (null = no limit) */
export const BRACKETS: Record<number, { name: string; turns: string; gameChangers: number | null; summary: string }> = {
  1: { name: 'Exhibition', turns: '~9 turns', gameChangers: 0, summary: 'Theme first. No Game Changers, two-card combos, mass land denial, or chained extra turns.' },
  2: { name: 'Battlecruiser', turns: '~8 turns', gameChangers: 0, summary: 'Long, incremental games. No Game Changers, two-card combos, mass land denial, or chained extra turns.' },
  3: { name: 'Clash', turns: '~7 turns', gameChangers: 3, summary: 'Up to 3 Game Changers (no Permanent Fast Mana). No two-card combos, mass land denial, or chained extra turns.' },
  4: { name: 'High-Power', turns: '~5 turns', gameChangers: 6, summary: 'Up to 6 Game Changers (max 3 Permanent Fast Mana). Combos and extra turns OK. No mass land denial.' },
  5: { name: 'Unlimited', turns: 'any', gameChangers: null, summary: 'No restrictions — includes cEDH.' },
};

export const GC_CATEGORY_LABEL: Record<string, string> = {
  fastmana: 'Permanent Fast Mana',
  tutor: 'Tutor',
  disruption: 'Disruption',
  advantage: 'Resource Advantage',
  combo: 'Combo Piece',
};

export interface BracketCard {
  card: ScryfallCard;
  qty: number;
}

export interface FoundCombo {
  id: string;
  cards: [string, string];
  results: string;
  prerequisites: string;
  tag: string;
  ignored: boolean;
}

export interface BracketResult {
  bracket: number;
  name: string;
  reasons: { bracket: number; text: string }[];
  gameChangers: { name: string; category: string }[];
  fastMana: string[];
  mld: { name: string; ignored: boolean }[];
  extraTurns: { name: string; ignored: boolean }[];
  tutors: string[];
  combos: FoundCombo[];
  dataMissing: boolean;
  target?: { bracket: number; ok: boolean; violations: string[] };
}

function keysFor(card: ScryfallCard): string[] {
  const keys = new Set([nameKey(card.name), nameKey(frontFace(card).name)]);
  return [...keys];
}

export function estimateBracket(
  cards: BracketCard[],
  data: BracketData | null,
  opts: { ignored?: Iterable<string>; target?: number | null } = {},
): BracketResult {
  const ignored = new Set([...(opts.ignored ?? [])].map((s) => s.toLowerCase()));
  const present = new Map<string, ScryfallCard>();
  for (const { card } of cards) for (const k of keysFor(card)) present.set(k, card);

  // Game Changers: Scryfall card flags are authoritative; data file is a fallback by name.
  const gcByName = new Map((data?.gameChangers ?? []).map((g) => [nameKey(g.n), g.c]));
  const gameChangers: { name: string; category: string }[] = [];
  const seenGc = new Set<string>();
  for (const { card } of cards) {
    if (seenGc.has(card.name)) continue;
    const fromData = keysFor(card).map((k) => gcByName.get(k)).find((x) => x !== undefined);
    if (card.game_changer || fromData !== undefined) {
      seenGc.add(card.name);
      gameChangers.push({ name: card.name, category: card.game_changer_category || fromData || '' });
    }
  }
  const fastMana = gameChangers.filter((g) => g.category === 'fastmana').map((g) => g.name);

  const inList = (list: string[] | undefined) => {
    const out: { name: string; ignored: boolean }[] = [];
    for (const n of list ?? []) {
      const card = present.get(nameKey(n));
      if (card && !out.some((o) => o.name === card.name)) out.push({ name: card.name, ignored: ignored.has(card.name.toLowerCase()) });
    }
    return out;
  };
  const mld = inList(data?.mld);
  const extraTurns = inList(data?.extraTurns);
  const tutors = inList(data?.tutors).map((t) => t.name);

  const combos: FoundCombo[] = [];
  for (const row of data?.combos ?? []) {
    const [a, b, id, tag, results, prereq] = row;
    if (present.has(nameKey(a)) && present.has(nameKey(b))) {
      combos.push({ id, cards: [a, b], results, prerequisites: prereq, tag, ignored: ignored.has(id.toLowerCase()) });
    }
  }

  const activeMld = mld.filter((m) => !m.ignored);
  const activeExtra = extraTurns.filter((m) => !m.ignored);
  const activeCombos = combos.filter((c) => !c.ignored);
  const gc = gameChangers.length;
  const fm = fastMana.length;

  const reasons: { bracket: number; text: string }[] = [];
  const list = (xs: string[], n = 4) => xs.slice(0, n).join(', ') + (xs.length > n ? ` +${xs.length - n} more` : '');
  if (gc > 6) reasons.push({ bracket: 5, text: `${gc} Game Changers — High-Power allows at most 6.` });
  if (fm > 3) reasons.push({ bracket: 5, text: `${fm} Permanent Fast Mana Game Changers (${list(fastMana)}) — High-Power allows at most 3.` });
  if (activeMld.length) reasons.push({ bracket: 5, text: `Mass land denial (${list(activeMld.map((m) => m.name))}) — not allowed in Brackets 1–4.` });
  if (gc > 3 && gc <= 6) reasons.push({ bracket: 4, text: `${gc} Game Changers — Clash allows at most 3.` });
  if (fm >= 1 && fm <= 3) reasons.push({ bracket: 4, text: `Permanent Fast Mana Game Changer${fm > 1 ? 's' : ''} (${list(fastMana)}) — not allowed in Clash or below.` });
  if (activeCombos.length) {
    reasons.push({
      bracket: 4,
      text: `${activeCombos.length} two-card combo${activeCombos.length > 1 ? 's' : ''} (${list(activeCombos.map((c) => c.cards.join(' + ')), 2)}) — Brackets 1–3 allow none.`,
    });
  }
  if (activeExtra.length > 1) {
    reasons.push({ bracket: 4, text: `${activeExtra.length} extra-turn cards (${list(activeExtra.map((m) => m.name))}) — Brackets 1–3 expect no more than one.` });
  }
  if (gc >= 1 && gc <= 3) reasons.push({ bracket: 3, text: `${gc} Game Changer${gc > 1 ? 's' : ''} (${list(gameChangers.map((g) => g.name))}) — Brackets 1–2 allow none.` });

  let bracket = Math.max(2, ...reasons.map((r) => r.bracket));
  reasons.sort((a, b) => b.bracket - a.bracket);

  let target: BracketResult['target'];
  if (opts.target && opts.target >= 1 && opts.target <= 5) {
    const t = opts.target;
    const violations = reasons.filter((r) => r.bracket > t).map((r) => r.text);
    target = { bracket: t, ok: violations.length === 0, violations };
    if (t === 1 && violations.length === 0) bracket = 1;
  }

  return {
    bracket,
    name: BRACKETS[bracket].name,
    reasons,
    gameChangers,
    fastMana,
    mld,
    extraTurns,
    tutors,
    combos,
    dataMissing: !data,
    target,
  };
}

/**
 * What stands next to a deck's number of Game Changers: how many its bracket allows, or the target bracket once the
 * user has set one; `over` when the deck has more than its target allows.
 */
export function gameChangerRoom(r: BracketResult): { text: string; over: boolean } {
  const max = BRACKETS[r.target?.bracket ?? r.bracket].gameChangers;
  if (max === null) return { text: 'no limit', over: false };
  if (r.target) return { text: `target allows ${max || 'none'}`, over: r.gameChangers.length > max };
  return { text: max ? `of ${max} allowed` : 'none allowed', over: false };
}

// ---------------- live bracket while building (name-based, no Scryfall fetch) ----------------

type DeckLine = { name: string; qty: number; board: string };

/** Minimal card for estimateBracket from a deck entry: Game Changers come from the daily list (bracket.json). */
export function entryCard(name: string): ScryfallCard {
  const faces = name.includes(' // ') ? name.split(' // ').map((n) => ({ name: n })) : undefined;
  return { name, card_faces: faces } as unknown as ScryfallCard;
}

/** Bracket of a deck from its entries (commander + main board), e.g. for the deck header and the Decks list. */
export function bracketForEntries(entries: DeckLine[], data: BracketData | null, opts: { ignored?: Iterable<string>; target?: number | null } = {}): BracketResult {
  return estimateBracket(
    entries.filter((e) => e.board === 'main' || e.board === 'commander').map((e) => ({ card: entryCard(e.name), qty: e.qty })),
    data,
    opts,
  );
}

const keysOf = (name: string) => [...new Set([nameKey(name), nameKey(name.split(' // ')[0])])];
const sameCard = (a: string, b: string) => keysOf(a).some((k) => keysOf(b).includes(k));

/** Why a card matters for brackets, in the context of a deck result (empty when it doesn't). */
export function cardBracketFlags(cardName: string, result: BracketResult): string[] {
  const flags: string[] = [];
  const gc = result.gameChangers.find((g) => sameCard(g.name, cardName));
  if (gc) flags.push(gc.category ? `Game Changer (${GC_CATEGORY_LABEL[gc.category] ?? gc.category})` : 'Game Changer');
  if (result.mld.some((m) => !m.ignored && sameCard(m.name, cardName))) flags.push('Mass land denial');
  if (result.extraTurns.some((m) => !m.ignored && sameCard(m.name, cardName))) flags.push('Extra turn');
  const partners = result.combos
    .filter((c) => !c.ignored && c.cards.some((n) => sameCard(n, cardName)))
    .map((c) => c.cards.find((n) => !sameCard(n, cardName)) ?? c.cards[0]);
  if (partners.length) flags.push(`Two-card combo with ${[...new Set(partners)].slice(0, 2).join(', ')}${partners.length > 2 ? '…' : ''}`);
  return flags;
}

export interface BracketImpact {
  before: number;
  after: number;
  flags: string[];
  target: number | null;
}

/** What adding one copy of `cardName` does to the deck's bracket. */
export function bracketImpact(deck: DeckLine[], cardName: string, data: BracketData | null, opts: { ignored?: string[]; target?: number | null } = {}): BracketImpact {
  const before = bracketForEntries(deck, data, opts);
  const inDeck = deck.some((e) => (e.board === 'main' || e.board === 'commander') && sameCard(e.name, cardName));
  const after = inDeck ? before : bracketForEntries([...deck, { name: cardName, qty: 1, board: 'main' }], data, opts);
  return { before: before.bracket, after: after.bracket, flags: cardBracketFlags(cardName, after), target: opts.target ?? null };
}

/** "Game Changer (Permanent Fast Mana) → Bracket 4 High-Power (was 2)"; '' for cards that don't affect brackets. */
export function impactText(i: BracketImpact): string {
  if (!i.flags.length) return '';
  const where = i.after > i.before ? `Bracket ${i.after} ${BRACKETS[i.after].name} (was ${i.before})` : `stays Bracket ${i.after} ${BRACKETS[i.after].name}`;
  const over = i.target && i.after > i.target ? ` — above your target Bracket ${i.target}` : '';
  return `${i.flags.join(' · ')} → ${where}${over}`;
}

/** Short badges per card for deck rows: name key → ['Fast mana' | 'GC' | 'MLD' | 'Extra turn' | 'Combo']. */
export function deckCardBadges(result: BracketResult): Map<string, string[]> {
  const m = new Map<string, string[]>();
  const add = (name: string, badge: string) => {
    for (const k of keysOf(name)) {
      const arr = m.get(k) ?? [];
      if (!arr.includes(badge)) arr.push(badge);
      m.set(k, arr);
    }
  };
  for (const g of result.gameChangers) add(g.name, g.category === 'fastmana' ? 'Fast mana' : 'GC');
  for (const x of result.mld) if (!x.ignored) add(x.name, 'MLD');
  for (const x of result.extraTurns) if (!x.ignored) add(x.name, 'Extra turn');
  for (const c of result.combos) if (!c.ignored) c.cards.forEach((n) => add(n, 'Combo'));
  return m;
}
export const badgesFor = (badges: Map<string, string[]>, name: string) => badges.get(nameKey(name)) ?? badges.get(nameKey(name.split(' // ')[0])) ?? [];
