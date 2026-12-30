/**
 * Reads the card in one camera picture, from coarse to fine:
 *   1. on a small copy: where is the card (corners.ts), and which one is it by its picture (fingerprint.ts);
 *   2. on the full picture, only where it matters: the set line at the bottom left (setline.ts) and the set symbol
 *      (symbol.ts), to tell the card's versions apart (version.ts).
 * It takes a few hundredths of a second and needs no connection. The title is cut out for the text reader (ocr.ts),
 * which helps when the picture alone isn't clear.
 */
import { type CornerNet, cornerNet, findCard, middleArea } from './corners.ts';
import { fingerprint, type Match, type PrintNet, printNet } from './fingerprint.ts';
import { type Layer, readNets } from './nn.ts';
import { cardArea, halved, type Picture, sampleArea, turned } from './picture.ts';
import { printedText, readSetLine } from './setline.ts';
import { stampSeen, symbolCode } from './symbol.ts';
import { CardTable } from './table.ts';
import { finishSeen, printedCode, rankVersions, type Version } from './version.ts';

/** Everything needed to read cards: the networks and the table of all cards. */
export interface Eyes {
  nets: Record<string, Layer[]>;
  find: CornerNet;
  fine: CornerNet;
  print: PrintNet;
  table: CardTable;
}

export function openEyes(netsFile: ArrayBuffer, tableFile: ArrayBuffer): Eyes {
  const nets = readNets(netsFile);
  const print = printNet(nets);
  return { nets, find: cornerNet(nets, 'find'), fine: cornerNet(nets, 'fine'), print, table: new CardTable(print, tableFile) };
}

export interface CardRead {
  /** 0..1: how sure it is that there is a card */
  sure: number;
  /** its corners in the picture, the card's top left first; null = no card */
  card: number[] | null;
  /** the most similar card by its picture; `gap` = how much less similar the next other card is */
  best: { look: number; name: string; sim: number; gap: number } | null;
  /** how the card is known: by its picture, or by its name as the words say it; null = it isn't yet */
  by: 'picture' | 'words' | null;
  /** the versions of that card, the likeliest first (none for a card that isn't in the table) */
  versions: Version[];
  /** foil or normal, if the set line says so */
  finish: 'foil' | 'nonfoil' | null;
  /** set code and number, when they can be read but no version in the table has them: a newer printing */
  printed: { set: string; cn: string } | null;
  /** the title line, grey, TITLE_W × TITLE_H (only when asked for) */
  title?: Uint8Array;
}

export interface ReadOptions {
  /** cut out the title line too, for the text reader */
  title?: boolean;
  /** the card's name as the words say it, for a picture that isn't clear */
  name?: string;
}

/** below this it isn't a card */
const SEEN = 0.5;
/** the picture is clearly this card: similar enough, and clearly more similar than any other card */
const SIM = 0.62;
const GAP = 0.07;
/** a picture that isn't clearly any card is looked at once more: more exactly, and upside down */
const AGAIN = 0.7;
const VERSIONS = 8;
/** number and set code together fit no version when they are this far off (see misfit) */
const OTHER = 8;
/** the title, in millimetres, and the size it is cut out at */
const TITLE = [3, 2.6, 54, 10] as const;
export const TITLE_W = 720;
export const TITLE_H = 104;

export function readCard(eyes: Eyes, pic: Picture, opts: ReadOptions = {}): CardRead {
  const { table, nets } = eyes;
  const area = middleArea(pic);
  let small = pic;
  let scale = 1;
  while ((area[2] - area[0]) / scale > 400) {
    small = halved(small);
    scale *= 2;
  }
  const at = area.map((v) => v / scale);
  let f = findCard(eyes.find, eyes.fine, small, at);
  const out: CardRead = { sure: f.sure, card: null, best: null, by: null, versions: [], finish: null, printed: null };
  if (f.sure < SEEN) return out;

  // which card: by its picture
  const match = (card: number[]): { card: number[]; print: Float32Array; found: Match[] } => {
    const print = fingerprint(eyes.print, small, card);
    return { card, print, found: table.looks.search(print, 60) };
  };
  let m = match(f.card);
  if (m.found[0].sim < AGAIN) {
    f = { ...findCard(eyes.find, eyes.fine, small, at, 2), sure: f.sure };
    for (const again of [match(f.card), match(turned(f.card))]) if (again.found[0].sim > m.found[0].sim) m = again;
  }
  const top = m.found[0];
  const next = m.found.find((x) => table.name(x.look) !== table.name(top.look)) ?? m.found[m.found.length - 1];
  const card = m.card.map((v) => v * scale);
  out.card = card;
  out.best = { look: top.look, name: table.name(top.look), sim: top.sim, gap: top.sim - next.sim };
  if (opts.title) out.title = titleStrip(pic, card);
  let looks: number[];
  if (top.sim >= SIM && out.best.gap >= GAP) {
    out.by = 'picture';
    looks = table.sameName(top.look);
  } else if (opts.name) {
    out.by = 'words';
    looks = table.looksOf(opts.name);
    const sims = looks.map((l) => table.looks.similarity(m.print, l));
    const sim = Math.max(0, ...sims);
    out.best = { look: looks[sims.indexOf(sim)] ?? -1, name: opts.name, sim, gap: 0 };
  } else return out;

  // which version: the details, on the full picture
  const line = readSetLine(nets, pic, card);
  const versions = rankVersions(table, looks, {
    sims: new Map(looks.map((l) => [l, table.looks.similarity(m.print, l)])),
    line,
    symbol: symbolCode(nets, pic, card),
    stamp: looks.some((l) => table.printings(l).some((p) => p.stamp)) ? stampSeen(nets, pic, card) : null,
  });
  out.versions = versions.slice(0, VERSIONS);
  const first = versions[0];
  const printed = printedText(line);
  if (first?.printing.line) out.finish = finishSeen(line, printedCode(first.printing, (s) => table.hasSet(s)));
  else if (!first && printed) out.finish = finishSeen(line, printed.set.toUpperCase());
  if (!first || first.clues.number + first.clues.code <= -OTHER) out.printed = printed;
  return out;
}

/** The title line of the card, straightened, in grey. */
export function titleStrip(pic: Picture, card: readonly number[]): Uint8Array {
  const rgb = sampleArea(pic, cardArea(card, ...TITLE), TITLE_W, TITLE_H);
  const n = TITLE_W * TITLE_H;
  return Uint8Array.from({ length: n }, (_, i) => 0.299 * rgb[i] + 0.587 * rgb[n + i] + 0.114 * rgb[2 * n + i]);
}
