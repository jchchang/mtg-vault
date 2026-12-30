/**
 * One stretch of scanning: picture after picture goes to the scanner, and what they say is added up (tracker.ts). Most
 * cards are known by their picture within two of them. Only when a picture isn't clear (glare, a new card) the title is
 * read as text, while the pictures go on; the name then narrows the search to that card's versions.
 */
import type { CardRead, ReadOptions } from './read';
import type { Shot } from './scanner';
import { type Step, Tracker } from './tracker';

/** what the title says */
export interface Words {
  name: string;
  /** read without a doubt; otherwise it counts when it is read twice, or when the picture fits */
  sure: boolean;
}

/** the words are read again after this time, to notice that another card took the place of the first */
const AGAIN_MS = 1000;

export class Session {
  private tracker = new Tracker();
  private want = false;
  private reading = false;
  /** the name to look for, when it was last read, and how often it couldn't be read since */
  private said: { name: string; at: number; misses: number } | null = null;
  /** a first, unsure reading */
  private maybe: string | null = null;

  constructor(
    /** may be exchanged for another one (with a newer table) at any time */
    public scanner: { read(p: Shot, o?: ReadOptions): Promise<CardRead> },
    /** reads the title strip (see titleStrip) */
    private words: (strip: Uint8Array) => Promise<Words | null>,
  ) {}

  /** The next picture; `now` in ms. */
  async look(shot: Shot, now: number): Promise<Step & { card: number[] | null }> {
    const { said } = this;
    const title = !this.reading && (said ? now - said.at >= AGAIN_MS : this.want);
    const r = await this.scanner.read(shot, { ...(title && { title }), ...(said && { name: said.name }) });
    if (r.title && r.by !== 'picture') void this.readWords(r.title, now, r.by ? undefined : r.best?.name);
    const step = this.tracker.feed(r, now);
    this.want = step.words;
    // the words belong to one card, not to the next one
    if (step.state === 'none' || r.by === 'picture') this.said = this.maybe = null;
    return { ...step, card: r.card };
  }

  private async readWords(strip: Uint8Array, now: number, looksLike: string | undefined) {
    this.reading = true;
    const before = this.said;
    try {
      const w = await this.words(strip);
      if (this.said !== before || (!before && !this.want)) return; // meanwhile it was taken away or its picture got clear
      if (!w) {
        if (before && ++before.misses > 1) this.said = null;
      } else if (w.sure || w.name === before?.name || w.name === looksLike || w.name === this.maybe) this.said = { name: w.name, at: now, misses: 0 };
      this.maybe = w?.name ?? null;
    } catch {
      /* no text reader (offline before its first use): the pictures alone go on */
    } finally {
      this.reading = false;
    }
  }

  /** The last card counts again when it is seen the next time. */
  forget() {
    this.tracker.forget();
    this.said = this.maybe = null;
  }
}
