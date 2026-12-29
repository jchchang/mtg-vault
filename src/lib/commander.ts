/**
 * Commander deck validation per the Comprehensive Rules effective 2026-11-06 (rule 903 + 702.124)
 * and the official banned list (via Scryfall legalities).
 *
 *  903.3   commander = legendary creature, legendary Vehicle, or legendary Spacecraft with P/T
 *          (or a card that says it "can be your commander")
 *  702.124 partner, partner—[text], partner with [name], choose a Background, Doctor's companion
 *  903.5a  exactly 100 cards including commander(s)
 *  903.5b  singleton except basic lands (and "A deck can have any number / up to N cards named …")
 *  903.5c  color identity ⊆ commander color identity
 *  903.5e  "Rulebreaker" commanders relax color identity for some cards
 *  903.5f  no sideboard (a companion lives outside the game)
 */
import { nameKey } from './normalize';
import type { Board, ScryfallCard } from './types';

export interface DeckCard {
  card: ScryfallCard;
  qty: number;
  board: Board;
}

export type IssueLevel = 'error' | 'warning' | 'info';
export interface Issue {
  level: IssueLevel;
  code: string;
  message: string;
  cards?: string[];
}

export interface CommanderCheckResult {
  legal: boolean;
  deckSize: number;
  commanders: string[];
  colorIdentity: string[];
  issues: Issue[];
}

const COLOR_ORDER = ['W', 'U', 'B', 'R', 'G'];
export const sortColors = (cs: Iterable<string>) => [...new Set(cs)].sort((a, b) => COLOR_ORDER.indexOf(a) - COLOR_ORDER.indexOf(b));

const FRONT_FACE_LAYOUTS = new Set(['transform', 'modal_dfc', 'flip', 'meld', 'adventure', 'reversible_card', 'prepare']);

export function frontFace(card: ScryfallCard): { name: string; type: string; text: string; power?: string; toughness?: string } {
  const f = card.card_faces?.[0];
  if (f && FRONT_FACE_LAYOUTS.has(card.layout)) {
    return {
      name: f.name,
      type: f.type_line ?? card.type_line ?? '',
      text: f.oracle_text ?? '',
      power: f.power ?? card.power,
      toughness: f.toughness ?? card.toughness,
    };
  }
  return {
    name: card.name,
    type: card.type_line ?? f?.type_line ?? '',
    text: card.oracle_text ?? card.card_faces?.map((x) => x.oracle_text ?? '').join('\n') ?? '',
    power: card.power ?? f?.power,
    toughness: card.toughness ?? f?.toughness,
  };
}

export function allText(card: ScryfallCard): string {
  if (card.oracle_text) return card.oracle_text;
  return (card.card_faces ?? []).map((f) => f.oracle_text ?? '').join('\n');
}

export function allTypes(card: ScryfallCard): string {
  if (card.card_faces?.length) return card.card_faces.map((f) => f.type_line ?? '').join(' // ');
  return card.type_line ?? '';
}

const hasWord = (s: string, w: string) => new RegExp(`(^|[\\s—-])${w}(?=$|[\\s—-])`, 'i').test(s);

export const isBasicLand = (card: ScryfallCard) => /\bBasic\b/.test(card.type_line ?? '') && /\bLand\b/.test(card.type_line ?? '');
export const isLand = (card: ScryfallCard) => hasWord(frontFace(card).type, 'Land');

export function isBackground(card: ScryfallCard): boolean {
  const t = frontFace(card).type;
  return hasWord(t, 'Legendary') && hasWord(t, 'Enchantment') && hasWord(t, 'Background');
}

export function isTimeLordDoctor(card: ScryfallCard): boolean {
  const t = frontFace(card).type;
  const sub = t.split('—')[1]?.trim() ?? '';
  return hasWord(t, 'Legendary') && hasWord(t, 'Creature') && sub === 'Time Lord Doctor';
}

/** 903.3 / 903.3a */
export function commanderEligibility(card: ScryfallCard): { ok: boolean; reason?: string } {
  const f = frontFace(card);
  if (/can be your commander/i.test(f.text)) return { ok: true };
  const legendary = hasWord(f.type, 'Legendary');
  if (!legendary) return { ok: false, reason: 'is not legendary' };
  if (hasWord(f.type, 'Creature')) return { ok: true };
  if (hasWord(f.type, 'Vehicle')) return { ok: true };
  if (hasWord(f.type, 'Spacecraft')) {
    return f.power != null && f.toughness != null
      ? { ok: true }
      : { ok: false, reason: 'is a Spacecraft without a power/toughness box' };
  }
  if (isBackground(card)) return { ok: false, reason: 'is a Background (needs a commander with "Choose a Background")' };
  return { ok: false, reason: 'is not a creature, Vehicle, or Spacecraft' };
}

export interface PartnerAbilities {
  partner: boolean;
  partnerWith?: string;
  partnerText?: string;
  chooseBackground: boolean;
  doctorsCompanion: boolean;
}

export function partnerAbilities(card: ScryfallCard): PartnerAbilities {
  const text = allText(card).replace(/\([^)]*\)/g, '');
  const lines = text.split('\n').map((l) => l.trim());
  const res: PartnerAbilities = { partner: false, chooseBackground: false, doctorsCompanion: false };
  for (const l of lines) {
    let m: RegExpExecArray | null;
    if ((m = /^Partner with (.+?)\s*$/i.exec(l))) res.partnerWith = m[1].trim();
    else if ((m = /^Partner\s*[—–-]\s*(.+?)\s*$/i.exec(l))) res.partnerText = m[1].trim().toLowerCase();
    else if (/^Friends forever\s*$/i.test(l)) res.partnerText = 'friends forever';
    else if (/^Partner\s*$/i.test(l)) res.partner = true;
    if (/^Choose a Background\s*$/i.test(l)) res.chooseBackground = true;
    if (/^Doctor['’]s companion\s*$/i.test(l)) res.doctorsCompanion = true;
  }
  return res;
}

/** 702.124: can these two be designated together? */
export function partnerPairing(a: ScryfallCard, b: ScryfallCard): { ok: boolean; via?: string; reason?: string } {
  const pa = partnerAbilities(a);
  const pb = partnerAbilities(b);
  const nameA = nameKey(frontFace(a).name);
  const nameB = nameKey(frontFace(b).name);
  if (pa.partner && pb.partner) return { ok: true, via: 'Partner' };
  if (pa.partnerWith && pb.partnerWith && nameKey(pa.partnerWith) === nameB && nameKey(pb.partnerWith) === nameA) {
    return { ok: true, via: 'Partner with' };
  }
  if (pa.partnerText && pa.partnerText === pb.partnerText) return { ok: true, via: `Partner—${pa.partnerText}` };
  if (pa.chooseBackground && isBackground(b)) return { ok: true, via: 'Choose a Background' };
  if (pb.chooseBackground && isBackground(a)) return { ok: true, via: 'Choose a Background' };
  if (pa.doctorsCompanion && isTimeLordDoctor(b)) return { ok: true, via: "Doctor's companion" };
  if (pb.doctorsCompanion && isTimeLordDoctor(a)) return { ok: true, via: "Doctor's companion" };
  const any = (p: PartnerAbilities) => p.partner || p.partnerWith || p.partnerText || p.chooseBackground || p.doctorsCompanion;
  if (!any(pa) && !any(pb)) return { ok: false, reason: 'Neither card has a partner ability, so you can only have one commander.' };
  return { ok: false, reason: 'Their partner abilities don’t match (rule 702.124f: different partner abilities can’t be combined).' };
}

type CardPredicate = (card: ScryfallCard) => boolean;

/** 903.5e "Rulebreaker — A deck with this commander can have … of any color identity and any basic land cards." */
export function rulebreakerExemptions(commander: ScryfallCard): { predicates: CardPredicate[]; text: string | null } {
  const text = allText(commander);
  const m = /A deck with this commander can have (.+?)\.(?:\s|$)/i.exec(text);
  if (!m) return { predicates: [], text: null };
  const predicates: CardPredicate[] = [];
  const clauses = m[1].split(/\s*,?\s+and any\s+|\s*,\s+any\s+/i);
  for (const raw of clauses) {
    const c = raw.replace(/^any\s+/i, '').trim();
    if (/^basic land cards$/i.test(c)) {
      predicates.push(isBasicLand);
      continue;
    }
    if (/^land cards$/i.test(c)) {
      predicates.push((card) => hasWord(allTypes(card), 'Land'));
      continue;
    }
    const mm = /^(.+?) cards(?: with mana value (\d+) or (greater|more|less|fewer))? of any color identity$/i.exec(c);
    if (!mm) continue;
    const groups = mm[1].split(/\s+and\s+|\s*,\s*|\s+or\s+/i).map((g) => g.trim().split(/\s+/));
    const mv = mm[2] ? Number.parseInt(mm[2], 10) : null;
    const dir = mm[3]?.toLowerCase();
    predicates.push((card) => {
      const types = allTypes(card);
      const typeOk = groups.some((words) => words.every((w) => hasWord(types, w)));
      if (!typeOk) return false;
      if (mv == null) return true;
      const cmc = card.cmc ?? 0;
      return dir === 'less' || dir === 'fewer' ? cmc <= mv : cmc >= mv;
    });
  }
  return { predicates, text: m[0] };
}

const NUMBER_WORDS: Record<string, number> = {
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, twenty: 20,
};

/** Copy limit in a singleton deck: Infinity for basics / "any number", N for "up to N", else 1. */
export function copyLimit(card: ScryfallCard): number {
  if (isBasicLand(card)) return Infinity;
  const text = allText(card);
  if (/A deck can have any number of cards named/i.test(text)) return Infinity;
  const m = /A deck can have up to (\w+) cards named/i.exec(text);
  if (m) return NUMBER_WORDS[m[1].toLowerCase()] ?? (Number.parseInt(m[1], 10) || 1);
  return 1;
}

const COMPANION_CHECKS: Record<string, { rule: string; check?: (deck: ScryfallCard[]) => string[] }> = {
  'lurrus of the dream-den': {
    rule: 'Each permanent card in your starting deck has mana value 2 or less.',
    check: (deck) => deck.filter((c) => isPermanentCard(c) && (c.cmc ?? 0) > 2).map((c) => c.name),
  },
  'gyruda, doom of depths': {
    rule: 'Your starting deck contains only cards with even mana values.',
    check: (deck) => deck.filter((c) => !isLand(c) && (c.cmc ?? 0) % 2 !== 0).map((c) => c.name),
  },
  'obosh, the preypiercer': {
    rule: 'Your starting deck contains only cards with odd mana values and land cards.',
    check: (deck) => deck.filter((c) => !isLand(c) && (c.cmc ?? 0) % 2 !== 1).map((c) => c.name),
  },
  'keruga, the macrosage': {
    rule: 'Your starting deck contains only cards with mana value 3 or greater and land cards.',
    check: (deck) => deck.filter((c) => !isLand(c) && (c.cmc ?? 0) < 3).map((c) => c.name),
  },
  'kaheera, the orphanguard': {
    rule: 'Each creature card in your starting deck is a Cat, Elemental, Nightmare, Dinosaur, or Beast card.',
    check: (deck) =>
      deck
        .filter((c) => hasWord(allTypes(c), 'Creature') && !['Cat', 'Elemental', 'Nightmare', 'Dinosaur', 'Beast'].some((t) => hasWord(allTypes(c), t)))
        .map((c) => c.name),
  },
  'jegantha, the wellspring': {
    rule: 'No card in your starting deck has more than one of the same mana symbol in its mana cost.',
    check: (deck) =>
      deck
        .filter((c) => {
          const costs = c.card_faces?.length ? c.card_faces.map((f) => f.mana_cost ?? '') : [c.mana_cost ?? ''];
          return costs.some((cost) => {
            const syms = cost.match(/\{[^}]+\}/g) ?? [];
            return new Set(syms).size !== syms.length;
          });
        })
        .map((c) => c.name),
  },
  'umori, the collector': {
    rule: 'Each nonland card in your starting deck shares a card type.',
    check: (deck) => {
      const nonland = deck.filter((c) => !isLand(c));
      const types = ['Artifact', 'Creature', 'Enchantment', 'Instant', 'Sorcery', 'Planeswalker', 'Battle', 'Kindred'];
      const shared = types.filter((t) => nonland.every((c) => hasWord(allTypes(c), t)));
      return shared.length ? [] : ['(no single card type shared by every nonland card)'];
    },
  },
  'lutri, the spellchaser': { rule: 'Each nonland card in your starting deck has a different name.', check: () => [] },
  'yorion, sky nomad': {
    rule: 'Your starting deck contains at least twenty cards more than the minimum deck size.',
    check: () => ['(impossible in Commander: the deck must be exactly 100 cards)'],
  },
  'zirda, the dawnwaker': { rule: 'Each permanent card in your starting deck has an activated ability.' },
};

function isPermanentCard(c: ScryfallCard): boolean {
  const t = frontFace(c).type;
  return ['Artifact', 'Creature', 'Enchantment', 'Land', 'Planeswalker', 'Battle'].some((w) => hasWord(t, w));
}

/** Validates a Commander deck. Pass every non-maybeboard card (with fresh Scryfall data). */
export function checkCommanderDeck(cards: DeckCard[]): CommanderCheckResult {
  const issues: Issue[] = [];
  const commanders = cards.filter((c) => c.board === 'commander');
  const main = cards.filter((c) => c.board === 'main');
  const side = cards.filter((c) => c.board === 'side');
  const deckCards = [...commanders, ...main];
  const deckSize = deckCards.reduce((s, c) => s + c.qty, 0);
  const commanderCount = commanders.reduce((s, c) => s + c.qty, 0);
  const ci = new Set<string>();
  commanders.forEach((c) => c.card.color_identity.forEach((x) => ci.add(x)));

  // --- commander(s)
  if (commanderCount === 0) {
    issues.push({ level: 'error', code: 'no-commander', message: 'No commander chosen. Mark your commander (tap a card → Move to Commander).' });
  } else if (commanderCount > 2 || commanders.length > 2) {
    issues.push({ level: 'error', code: 'too-many-commanders', message: `You have ${commanderCount} commanders; the maximum is two (with a partner ability).`, cards: commanders.map((c) => c.card.name) });
  } else {
    const [a, b] = commanders;
    if (commanderCount === 2 && commanders.length === 1) {
      issues.push({ level: 'error', code: 'duplicate-commander', message: 'The same card can’t be both commanders.', cards: [a.card.name] });
    }
    for (const c of commanders) {
      const elig = commanderEligibility(c.card);
      if (!elig.ok && !(b && isBackground(c.card) && partnerPairing(a.card, b.card).ok)) {
        issues.push({ level: 'error', code: 'not-eligible', message: `${c.card.name} can’t be your commander: it ${elig.reason}.`, cards: [c.card.name] });
      }
    }
    if (b) {
      const pairing = partnerPairing(a.card, b.card);
      if (!pairing.ok) {
        issues.push({ level: 'error', code: 'bad-partners', message: `${a.card.name} + ${b.card.name}: ${pairing.reason}`, cards: [a.card.name, b.card.name] });
      } else {
        issues.push({ level: 'info', code: 'partners', message: `Two commanders allowed via ${pairing.via}.` });
      }
    }
  }

  // --- deck size (903.5a)
  if (deckSize !== 100) {
    issues.push({
      level: 'error',
      code: 'deck-size',
      message: `Deck has ${deckSize} cards (including commander${commanderCount > 1 ? 's' : ''}); Commander requires exactly 100 — ${deckSize < 100 ? `add ${100 - deckSize}` : `remove ${deckSize - 100}`}.`,
    });
  }

  // --- legality / banned list
  const banned = new Set<string>();
  const notLegal = new Set<string>();
  for (const c of deckCards) {
    const l = c.card.legalities?.commander;
    if (l === 'banned') banned.add(c.card.name);
    else if (l === 'not_legal') notLegal.add(c.card.name);
  }
  if (banned.size) issues.push({ level: 'error', code: 'banned', message: `Banned in Commander: ${[...banned].join(', ')}.`, cards: [...banned] });
  if (notLegal.size) {
    issues.push({ level: 'error', code: 'not-legal', message: `Not legal in Commander (e.g. Un-cards, digital-only, conspiracies): ${[...notLegal].join(', ')}.`, cards: [...notLegal] });
  }

  // --- color identity (903.5c/d/e)
  if (commanderCount > 0) {
    const exemptions = commanders.flatMap((c) => rulebreakerExemptions(c.card).predicates);
    const rbTexts = commanders.map((c) => rulebreakerExemptions(c.card).text).filter(Boolean);
    const offenders: string[] = [];
    for (const c of main) {
      const outside = c.card.color_identity.filter((x) => !ci.has(x));
      if (!outside.length) continue;
      if (exemptions.some((p) => p(c.card))) continue;
      offenders.push(`${c.card.name} (${sortColors(c.card.color_identity).join('') || 'C'})`);
    }
    if (offenders.length) {
      issues.push({
        level: 'error',
        code: 'color-identity',
        message: `Outside your commander’s color identity (${sortColors(ci).join('') || 'colorless'}): ${offenders.join(', ')}.`,
        cards: offenders.map((o) => o.replace(/ \([^)]*\)$/, '')),
      });
    }
    if (rbTexts.length) issues.push({ level: 'info', code: 'rulebreaker', message: `Rulebreaker applied: “${rbTexts.join(' ')}”` });
  }

  // --- singleton (903.5b)
  const byName = new Map<string, { name: string; qty: number; limit: number }>();
  for (const c of deckCards) {
    const key = nameKey(c.card.name);
    const cur = byName.get(key) ?? { name: c.card.name, qty: 0, limit: copyLimit(c.card) };
    cur.qty += c.qty;
    byName.set(key, cur);
  }
  const dupes = [...byName.values()].filter((v) => v.qty > v.limit);
  if (dupes.length) {
    issues.push({
      level: 'error',
      code: 'singleton',
      message: `Singleton rule: ${dupes.map((d) => `${d.qty}× ${d.name}${Number.isFinite(d.limit) && d.limit > 1 ? ` (max ${d.limit})` : ''}`).join(', ')}.`,
      cards: dupes.map((d) => d.name),
    });
  }

  // --- sideboard / companion (903.5f, 903.11)
  if (side.length) {
    const companions = side.filter((c) => /(^|\n)Companion\s*[—–-]/.test(allText(c.card)));
    const others = side.filter((c) => !companions.includes(c));
    if (companions.length > 1) {
      issues.push({ level: 'error', code: 'companions', message: 'Only one companion is allowed.', cards: companions.map((c) => c.card.name) });
    }
    for (const comp of companions.slice(0, 1)) {
      const outside = comp.card.color_identity.filter((x) => !ci.has(x));
      if (outside.length) {
        issues.push({ level: 'error', code: 'companion-ci', message: `Companion ${comp.card.name} is outside your commander’s color identity.`, cards: [comp.card.name] });
      }
      if (byName.has(nameKey(comp.card.name))) {
        issues.push({ level: 'error', code: 'companion-dupe', message: `Companion ${comp.card.name} can’t also be in your deck.`, cards: [comp.card.name] });
      }
      if (comp.card.legalities?.commander === 'banned') {
        issues.push({ level: 'error', code: 'companion-banned', message: `${comp.card.name} is banned as a companion in Commander.`, cards: [comp.card.name] });
      }
      const rule = COMPANION_CHECKS[nameKey(comp.card.name)];
      if (rule?.check) {
        const bad = rule.check(deckCards.map((d) => d.card));
        if (bad.length) {
          issues.push({ level: 'error', code: 'companion-rule', message: `Companion ${comp.card.name} requirement not met (“${rule.rule}”): ${bad.slice(0, 12).join(', ')}${bad.length > 12 ? '…' : ''}.`, cards: bad });
        } else {
          issues.push({ level: 'info', code: 'companion-ok', message: `Companion ${comp.card.name}: requirement met.` });
        }
      } else if (rule) {
        issues.push({ level: 'warning', code: 'companion-manual', message: `Companion ${comp.card.name}: check “${rule.rule}” manually.` });
      }
    }
    if (others.length) {
      issues.push({
        level: 'warning',
        code: 'sideboard',
        message: `Commander doesn’t use sideboards (903.5f): ${others.reduce((s, c) => s + c.qty, 0)} sideboard card(s) aren’t part of the deck.`,
        cards: others.map((c) => c.card.name),
      });
    }
  }

  return {
    legal: !issues.some((i) => i.level === 'error'),
    deckSize,
    commanders: commanders.map((c) => c.card.name),
    colorIdentity: sortColors(ci),
    issues,
  };
}
