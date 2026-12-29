/** Basic legality checks for non-Commander formats (60-card constructed, Brawl, Oathbreaker…). */
import { copyLimit, type DeckCard, type Issue } from './commander';
import { nameKey } from './normalize';

const SINGLETON_60 = new Set(['brawl', 'standardbrawl', 'oathbreaker']);

export function checkConstructed(cards: DeckCard[], format: string): { legal: boolean; issues: Issue[]; deckSize: number } {
  const issues: Issue[] = [];
  const main = cards.filter((c) => c.board === 'main' || c.board === 'commander');
  const side = cards.filter((c) => c.board === 'side');
  const deckSize = main.reduce((s, c) => s + c.qty, 0);
  const sideSize = side.reduce((s, c) => s + c.qty, 0);
  const singleton = SINGLETON_60.has(format);

  if (singleton) {
    if (deckSize !== 60) issues.push({ level: 'error', code: 'deck-size', message: `${format === 'oathbreaker' ? 'Oathbreaker' : 'Brawl'} decks have exactly 60 cards (you have ${deckSize}).` });
  } else if (deckSize < 60) {
    issues.push({ level: 'error', code: 'deck-size', message: `Main deck has ${deckSize} cards; the minimum is 60.` });
  }
  if (!singleton && sideSize > 15) issues.push({ level: 'error', code: 'sideboard-size', message: `Sideboard has ${sideSize} cards; the maximum is 15.` });

  const counts = new Map<string, { name: string; qty: number; limit: number; restricted: boolean }>();
  for (const c of [...main, ...(singleton ? [] : side)]) {
    const k = nameKey(c.card.name);
    const restricted = c.card.legalities?.[format] === 'restricted';
    const baseLimit = copyLimit(c.card);
    const limit = Number.isFinite(baseLimit) && baseLimit === 1 ? (singleton ? 1 : restricted ? 1 : 4) : baseLimit;
    const cur = counts.get(k) ?? { name: c.card.name, qty: 0, limit, restricted };
    cur.qty += c.qty;
    counts.set(k, cur);
  }
  const over = [...counts.values()].filter((v) => v.qty > v.limit);
  if (over.length) {
    issues.push({
      level: 'error',
      code: 'copies',
      message: `Too many copies: ${over.map((o) => `${o.qty}× ${o.name} (max ${o.limit}${o.restricted ? ', restricted' : ''})`).join(', ')}.`,
      cards: over.map((o) => o.name),
    });
  }
  const banned = new Set<string>();
  const notLegal = new Set<string>();
  for (const c of [...main, ...side]) {
    const l = c.card.legalities?.[format];
    if (l === 'banned') banned.add(c.card.name);
    else if (l === 'not_legal' || l === undefined) notLegal.add(c.card.name);
  }
  if (banned.size) issues.push({ level: 'error', code: 'banned', message: `Banned: ${[...banned].join(', ')}.`, cards: [...banned] });
  if (notLegal.size) issues.push({ level: 'error', code: 'not-legal', message: `Not legal in this format: ${[...notLegal].join(', ')}.`, cards: [...notLegal] });
  return { legal: !issues.some((i) => i.level === 'error'), issues, deckSize };
}
