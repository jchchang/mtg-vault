/**
 * Which version of a card was scanned. Once the card is known, all its printings are ranked by how well they explain
 * what was seen: the picture (art, frame and border), the number and set code at the bottom left, the dot or star
 * between them, the set symbol, and a promo's stamp. Each clue counts as much as it proved worth on thousands of test
 * pictures, and an unreadable clue simply doesn't change the order.
 */
import { DOT, LETTER, misfit, type SetLine, signsOf, STAR } from './setline.ts';
import { symbolMatch } from './symbol.ts';
import type { CardTable, Printing } from './table.ts';

/** What was seen of one card in a picture. */
export interface Seen {
  /** how similar the picture is to each of the card's looks */
  sims: ReadonlyMap<number, number>;
  line: SetLine | null;
  /** the code of the set symbol, and the logarithms of how likely there is no stamp, a planeswalker mark, a date (symbol.ts) */
  symbol: Float32Array | null;
  stamp: Float32Array | null;
}

export interface Version {
  printing: Printing;
  look: number;
  score: number;
  /** 0..1: how likely it is this one, among the card's versions */
  share: number;
  clues: Clues;
}

/** The List and the like reprint a card as it was, with a mark at the bottom left: "DDG-66" is number 66 of DDG. */
function original(p: Printing): { set: string; cn: string } | null {
  const i = p.set === 'plst' ? p.cn.lastIndexOf('-') : -1;
  return i > 0 ? { set: p.cn.slice(0, i).toLowerCase(), cn: p.cn.slice(i + 1) } : null;
}

/** The set code printed on the card: promos and tokens have a set of their own at Scryfall (PBLB, TBLB), not on the card. */
export function printedCode(p: Printing, known: (set: string) => boolean): string {
  const set = original(p)?.set ?? p.set;
  return (set.length === 4 && known(set.slice(1)) ? set.slice(1) : set).toUpperCase();
}

/** The number printed on the card, and whether The List's planeswalker mark is in front of it. */
export function printedNumber(p: Printing): { digits: string; mark: boolean } {
  const o = original(p);
  return { digits: (o?.cn ?? p.cn).match(/\d+/)?.[0] ?? '', mark: !!o };
}

/** a misreading can't cost more than this, so one bad clue doesn't outvote all others */
const CAP = 9;
/** a symbol nobody has a picture of counts as neither fitting (about 0.7) nor not fitting (about 0.1) */
const NO_SYMBOL = 0.4;
const MARK = signsOf('@');

/**
 * What each clue is worth, fitted on simulated camera pictures (scripts/scan-train/): picture and set symbol per 1.0 of
 * similarity, number, set code and stamp per point of misfit. The last two are how rare such cards are in real piles:
 * without a sign of it, a card is neither a stamped promo nor a scarce printing.
 */
export const WEIGHTS = { picture: 50, number: 0.65, code: 0.3, symbol: 10, stamp: 1.4, promo: 1.6, scarce: 3 };
export type Clues = Record<keyof typeof WEIGHTS, number>;
/**
 * How much rarer than the ordinary card. A prerelease date that Scryfall's pictures don't show may go unnoticed, so
 * nothing else would speak against such a card; but they are all foil, and among foils they aren't that rare.
 */
const RARER = { '': 0, mark: -1, date: -1, 'date?': -1.5 };
const RARER_FOIL = -0.6;

/** The clues for one printing, each as a number that is better when higher. */
export function clues(p: Printing, sim: number, seen: Seen, table: Pick<CardTable, 'symbol'>, known: (set: string) => boolean): Clues {
  const out: Clues = { picture: sim, number: 0, code: 0, symbol: 0, stamp: 0, promo: RARER[p.stamp ?? ''], scarce: p.scarce ? -1 : 0 };
  const { line, stamp } = seen;
  if (line) {
    const { digits, mark } = printedNumber(p);
    const pre = mark ? MARK : [];
    if (p.line) {
      const old = digits.padStart(3, '0');
      out.number = -Math.min(CAP, misfit(line.top, [...pre, ...signsOf(old)], true), misfit(line.top, [...pre, LETTER, ...signsOf(digits.padStart(4, '0'))]), misfit(line.top, [...pre, LETTER, ...signsOf(old)]));
      const finish: number[] = [];
      if (p.finishes.includes('nonfoil') || !p.finishes.length) finish.push(DOT);
      if (p.finishes.length > 1 || !finish.length) finish.push(STAR);
      const code = printedCode(p, known);
      out.code = -Math.min(CAP, misfit(line.bottom, [...signsOf(code), finish], true));
      if (p.stamp === 'date?' && finishSeen(line, code) === 'foil') out.promo = RARER_FOIL;
    } else {
      out.number = -Math.min(CAP, misfit(line.top, pre));
      out.code = -Math.min(CAP, misfit(line.bottom, []));
    }
  }
  if (seen.symbol) {
    const s = table.symbol(original(p)?.set ?? p.set, p.rarity);
    out.symbol = s ? symbolMatch(seen.symbol, s) : NO_SYMBOL;
  }
  if (stamp) {
    const fits = p.stamp === 'mark' ? stamp[1] : p.stamp === 'date' ? stamp[2] : p.stamp ? Math.max(stamp[0], stamp[2]) : stamp[0];
    out.stamp = -Math.min(CAP, Math.max(...stamp) - fits);
  }
  return out;
}

/** All versions of a card (given by its looks), the likeliest first. */
export function rankVersions(table: CardTable, looks: readonly number[], seen: Seen): Version[] {
  const known = (set: string) => table.hasSet(set);
  const all: Version[] = [];
  const at = new Map<string, number>();
  for (const look of looks) {
    const sim = seen.sims.get(look) ?? -1;
    for (const printing of table.printings(look)) {
      const c = clues(printing, sim, seen, table, known);
      const score = (Object.keys(WEIGHTS) as (keyof typeof WEIGHTS)[]).reduce((s, k) => s + WEIGHTS[k] * c[k], 0);
      // (both sides of a double-faced card list the same printings)
      const id = `${printing.set} ${printing.cn}`;
      const i = at.get(id);
      if (i === undefined) {
        at.set(id, all.length);
        all.push({ printing, look, score, share: 0, clues: c });
      } else if (score > all[i].score) Object.assign(all[i], { look, score, clues: c });
    }
  }
  all.sort((a, b) => b.score - a.score);
  const sum = all.reduce((s, v) => s + Math.exp(v.score - all[0].score), 0);
  for (const v of all) v.share = Math.exp(v.score - all[0].score) / sum;
  return all;
}

/** Foil or normal, from the star or dot after the set code; null when it can't be made out. */
export function finishSeen(line: SetLine | null, code: string): 'foil' | 'nonfoil' | null {
  if (!line) return null;
  const star = misfit(line.bottom, [...signsOf(code), [STAR]], true);
  const dot = misfit(line.bottom, [...signsOf(code), [DOT]], true);
  if (Math.min(star, dot) > 3 || Math.abs(star - dot) < 1.5) return null;
  return star < dot ? 'foil' : 'nonfoil';
}
