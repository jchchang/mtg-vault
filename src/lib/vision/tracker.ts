/**
 * From single pictures to scanned cards: the camera delivers several reads a second, some blurred or with a finger in
 * front. A card counts when two pictures agree on it, its version when the clues of all pictures together make it
 * certain (or time is up), and a second copy when the card has been away. (Pure: the time comes with each read.)
 */
import type { CardRead } from './read.ts';
import type { Version } from './version.ts';

export interface Found {
  name: string;
  /** the likeliest first; none for a card that isn't in the table */
  versions: Version[];
  /** the version is beyond reasonable doubt */
  certain: boolean;
  finish: 'foil' | 'nonfoil' | null;
  /** set code and number as printed, when none of the versions has them (see CardRead) */
  printed: CardRead['printed'];
}

export interface Step {
  /** nothing there · a card it can't make out yet · a card it is working on · the card scanned last */
  state: 'none' | 'seen' | 'reading' | 'same';
  /** the card's name as far as it is known */
  name: string | null;
  /** a new card for the list */
  add: Found | null;
  /** while it is worked on: the version it will probably be, so its data can be fetched meanwhile */
  likely: Version | null;
  /** the picture alone isn't clear: read the title too */
  words: boolean;
}

/** pictures that must agree on the card, and on another version of the card that was there just now */
const AGREE = 2;
const AGREE_OTHER = 4;
/** the version is certain from this share on; otherwise the best guess is taken after this time */
const CERTAIN = 0.9;
const PATIENCE_MS = 800;
/** two pictures in a row without the card, and this long since it was seen: it has been taken away */
const GONE_MS = 450;
const GONE_READS = 2;
/** unclear for this long: the words are needed */
const WORDS_MS = 250;
/** What a single picture says (a photo): null when it isn't clear. */
export function foundIn(r: CardRead): Found | null {
  if (!r.by || !r.best) return null;
  return { name: r.best.name, versions: r.versions, certain: !r.printed && (r.versions[0]?.share ?? 0) >= CERTAIN, finish: r.finish, printed: r.printed };
}

const idOf = (v: Version) => `${v.printing.set} ${v.printing.cn}`;

interface Work {
  name: string;
  since: number;
  seen: number;
  reads: number;
  /** the scores of each version, summed up over the pictures; `least`: the same for one that no picture mentioned */
  versions: Map<string, { v: Version; sum: number }>;
  least: number;
  finish: Found['finish'];
  /** what is printed on a card without a fitting version, and how often it was read like this */
  printed: Map<string, { times: number; text: Found['printed'] }>;
}

export class Tracker {
  private work: Work | null = null;
  private last: { name: string; id: string; certain: boolean; seen: number; missed: number } | null = null;
  private unclearSince: number | null = null;

  /** The last card counts again when it is seen the next time. */
  forget() {
    this.last = null;
    this.work = null;
  }

  feed(r: CardRead, now: number): Step {
    const { best } = r;
    // (counted in pictures too: while its page was open nothing was read, and the card may still lie there)
    if (this.last && r.by && best?.name === this.last.name) this.last.missed = 0;
    else if (this.last && ++this.last.missed >= GONE_READS && now - this.last.seen > GONE_MS) this.last = null;
    if (this.work && now - this.work.seen > PATIENCE_MS) this.work = null;
    if (!best) {
      this.unclearSince = null;
      return { state: 'none', name: null, add: null, likely: null, words: false };
    }
    if (!r.by) {
      this.unclearSince ??= now;
      return { state: 'seen', name: null, add: null, likely: null, words: now - this.unclearSince >= WORDS_MS };
    }
    this.unclearSince = null;
    if (this.last?.name === best.name) {
      this.last.seen = now;
      // the same card, unless this is clearly another version of it
      const top = r.versions[0];
      if (!this.last.certain || !top || top.share < CERTAIN || idOf(top) === this.last.id) {
        if (this.work?.name === best.name) this.work = null;
        return { state: 'same', name: best.name, add: null, likely: null, words: false };
      }
    }
    let w = this.work;
    if (!w || w.name !== best.name) w = this.work = { name: best.name, since: now, seen: now, reads: 0, versions: new Map(), least: 0, finish: null, printed: new Map() };
    w.seen = now;
    w.reads++;
    w.finish ??= r.finish;
    if (r.printed) {
      const id = `${r.printed.set} ${r.printed.cn}`;
      w.printed.set(id, { times: (w.printed.get(id)?.times ?? 0) + 1, text: r.printed });
    }
    const versions = this.addUp(w, r.versions);
    const printed = [...w.printed.values()].sort((a, b) => b.times - a.times)[0];
    /** most pictures say it is a version that isn't in the table */
    const other = !versions.length || (printed?.times ?? 0) * 2 > w.reads;
    const certain = !other && versions[0].share >= CERTAIN;
    if (w.reads < (this.last?.name === best.name ? AGREE_OTHER : AGREE) || (!certain && now - w.since < PATIENCE_MS)) {
      const likely = !other && versions[0].share >= 0.5 ? versions[0] : null;
      return { state: 'reading', name: w.name, add: null, likely, words: false };
    }
    this.last = { name: w.name, id: versions.length ? idOf(versions[0]) : '', certain, seen: now, missed: 0 };
    this.work = null;
    return { state: 'same', name: w.name, add: { name: w.name, versions, certain, finish: w.finish, printed: (other && printed?.text) || null }, likely: null, words: false };
  }

  /**
   * The versions by all pictures so far. More pictures of the same scene make the reading less noisy, but what looks
   * alike stays alike: together they count at most twice as much as one, however many there are.
   */
  private addUp(w: Work, seen: readonly Version[]): Version[] {
    const least = seen.length ? seen[seen.length - 1].score : 0;
    const now = new Map(seen.map((v) => [idOf(v), v]));
    for (const [id, x] of w.versions) x.sum += now.get(id)?.score ?? least;
    for (const [id, v] of now) if (!w.versions.has(id)) w.versions.set(id, { v, sum: w.least + v.score });
    w.least += least;
    const all = [...w.versions.values()].map(({ v, sum }) => ({ ...v, score: (2 * sum) / (w.reads + 1) })).sort((a, b) => b.score - a.score);
    const total = all.reduce((s, v) => s + Math.exp(v.score - all[0].score), 0);
    return all.map((v) => ({ ...v, share: Math.exp(v.score - all[0].score) / total }));
  }
}
