/**
 * Rules of the Scan tab (pure, no browser APIs): which card name an OCR'd line of the title says, when the camera is on,
 * the card outline over the camera view, and how the title's picture is prepared for the text reader (src/lib/ocr.ts).
 * Cards are recognised by their picture in src/lib/vision/; src/screens/ScanScreen.tsx is the camera UI.
 */
import { editDistance, type NameIndex, normalizeForSearch, searchNames } from './fuzzy.ts';

// ---------------- card name ----------------

export interface NameMatch {
  /** the catalog name (full name for double-faced cards: "Delver of Secrets // Insectile Aberration") */
  name: string;
  /** 0..1: 1 = the OCR text is exactly the (front face) name */
  score: number;
  /** the part of the OCR line that matched */
  text: string;
}

/** normalized name / front face → catalog name, built once per index */
const exactCache = new WeakMap<NameIndex, Map<string, string>>();
function exactMap(index: NameIndex): Map<string, string> {
  let m = exactCache.get(index);
  if (m) return m;
  m = new Map();
  index.norm.forEach((n, i) => {
    // Un-cards with blanks ("Wizards of the _____") would match ordinary text once the blank is dropped
    if (!index.names[i].includes('_')) m!.set(n, index.names[i]);
  });
  // double-faced / adventure cards print only the front name in the title bar
  index.names.forEach((name) => {
    if (!name.includes(' // ') || name.includes('_')) return;
    const front = normalizeForSearch(name.split(' // ')[0]);
    if (front && !m!.has(front)) m!.set(front, name);
  });
  exactCache.set(index, m);
  return m;
}

const letters = (s: string) => s.replace(/[^a-z]/g, '').length;
/** letters in the words that are likely real (3+ letters): mana symbols and frame bits read as "2G", "X", "|" don't count */
const solid = (tokens: readonly string[]) => tokens.reduce((n, t) => n + (letters(t) >= 3 ? letters(t) : 0), 0);

/** 0..1 similarity of two normalized strings (1 - edit distance / longer length). */
export function similarity(a: string, b: string): number {
  const len = Math.max(a.length, b.length);
  if (!len) return 0;
  const max = Math.max(1, Math.floor(len * 0.45));
  const d = editDistance(a, b, max);
  return d > max ? 0 : 1 - d / len;
}

function nameSimilarity(text: string, name: string): number {
  const full = normalizeForSearch(name);
  let s = similarity(text, full);
  if (name.includes(' // ')) s = Math.max(s, similarity(text, normalizeForSearch(name.split(' // ')[0])));
  return s;
}

/** The lowest similarity that counts as a read: short names must be read exactly, long ones may have a few OCR errors. */
export function minScore(text: string): number {
  const n = letters(text);
  return n <= 4 ? 1 : n <= 7 ? 0.84 : n <= 11 ? 0.74 : 0.68;
}

/** the same OCR text comes back frame after frame: remember the typo-tolerant lookups */
const fuzzyCache = new Map<string, string[]>();
function fuzzyNames(index: NameIndex, text: string): string[] {
  const key = text;
  let v = fuzzyCache.get(key);
  if (!v) {
    v = searchNames(index, text, 8).filter((n) => !n.includes('_'));
    if (fuzzyCache.size > 600) fuzzyCache.clear();
    fuzzyCache.set(key, v);
  }
  return v;
}

/** below this (similarity × share of the line explained) a read is too weak to name a card */
const MIN_TITLE_SCORE = 0.65;

/** text printed on every card that must never be read as a name */
const BOILERPLATE = /wizards of the coast|\billus\b|™|©/i;

/**
 * The card name in one OCR'd line of the title bar, or null. The line may carry junk around the name (the mana cost
 * read as "2G" / "@", bits of the frame read as "|" or "J"), so runs of words are tried, exact and typo-tolerant, and the
 * one that explains most of the line wins: "Notii S Wellspring" is Norn's Wellspring, not the card Wellspring.
 * `score` = similarity × how much of the line's real words the name accounts for.
 */
export function matchTitle(index: NameIndex, raw: string): NameMatch | null {
  if (BOILERPLATE.test(raw)) return null;
  const tokens = normalizeForSearch(raw).split(' ').filter(Boolean);
  const n = tokens.length;
  if (!n || letters(tokens.join('')) < 3) return null;
  const total = Math.max(1, solid(tokens));
  const exact = exactMap(index);
  let best: NameMatch | null = null;
  /** per run of words, the score of each name: two names fitting the same words equally well = an ambiguous read */
  const byRun = new Map<string, Map<string, number>>();
  let bestRun = '';
  const consider = (name: string, sim: number, s: number, e: number) => {
    const text = tokens.slice(s, e).join(' ');
    // one misread word matches too many names: a single-word typo match must be close
    if (sim < minScore(text) || (sim < 1 && e - s === 1 && sim < 0.85)) return;
    const coverage = Math.min(1, solid(tokens.slice(s, e)) / total);
    const score = sim * coverage ** 1.2;
    if (score < MIN_TITLE_SCORE) return;
    const run = `${s}:${e}`;
    const names = byRun.get(run) ?? new Map<string, number>();
    names.set(name, Math.max(names.get(name) ?? 0, score));
    byRun.set(run, names);
    if (!best || score > best.score || (score === best.score && text.length > best.text.length)) {
      best = { name, score, text };
      bestRun = run;
    }
  };
  /** null when another name scored (almost) the same: "breath of t je" is Breath of Life or Breath of Fire */
  const settle = (): NameMatch | null => {
    const b = best as NameMatch | null;
    if (!b || b.score >= 0.95) return b;
    for (const [name, score] of byRun.get(bestRun) ?? []) if (name !== b.name && b.score - score < 0.03) return null;
    return b;
  };
  // exact runs of words
  for (let len = Math.min(n, 14); len >= 1; len--) {
    for (let s = 0; s + len <= n; s++) {
      const cand = tokens.slice(s, s + len).join(' ');
      const hit = exact.get(cand);
      if (!hit) continue;
      // a short name ("Fog", "Ice") only counts when the rest of the line is short junk (mana symbols, frame bits)
      const rest = [...tokens.slice(0, s), ...tokens.slice(s + len)];
      if (letters(cand) < 3 || (letters(cand) <= 4 && rest.some((t) => letters(t) >= 3))) continue;
      consider(hit, 1, s, s + len);
    }
  }
  const sure = best as NameMatch | null;
  if (sure && sure.score >= 0.97) return sure;
  // typo-tolerant: drop up to 2 leading and 3 trailing junk words
  for (let s = 0; s <= Math.min(2, n - 1); s++) {
    for (let e = n; e >= Math.max(s + 1, n - 3); e--) {
      const cand = tokens.slice(s, e).join(' ');
      if (letters(cand) < 4) continue;
      for (const name of fuzzyNames(index, cand)) consider(name, nameSimilarity(cand, name), s, e);
      const b = best as NameMatch | null;
      if (b && b.score >= 0.95) return b;
    }
  }
  return settle();
}

/** The best name among several OCR'd lines. */
export function bestTitle(index: NameIndex, lines: readonly string[]): NameMatch | null {
  let best: NameMatch | null = null;
  for (const line of lines) {
    const m = matchTitle(index, line);
    if (m && (!best || m.score > best.score || (m.score === best.score && m.text.length > best.text.length))) best = m;
  }
  return best;
}

/** One reading is enough: a name of some length, read (nearly) exactly. */
export const sureName = (m: NameMatch): boolean => m.score >= 0.97 && letters(normalizeForSearch(m.name.split(' // ')[0])) >= 8;

/** One line of OCR output with its box (pixels). */
export interface OcrLine {
  text: string;
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

/**
 * Lines to try as the name, top to bottom: OCR often returns one printed line as several pieces ("Kni ht o" +
 * "(Few Benalia"), so pieces on the same row are joined left to right. (Not the pieces alone: "(Few Benalia" would
 * match New Benalia, as if the rest of the line weren't there.)
 */
export function titleCandidates(lines: readonly OcrLine[]): string[] {
  const segs = lines.filter((l) => l.text.trim()).sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0);
  const rows: OcrLine[][] = [];
  for (const l of segs) {
    const h = Math.max(1, l.y1 - l.y0);
    const row = rows.find((r) => {
      const top = Math.max(...r.map((x) => x.y0));
      const bottom = Math.min(...r.map((x) => x.y1));
      const rh = Math.max(1, Math.min(...r.map((x) => x.y1 - x.y0)));
      // vertical overlap of at least half the shorter piece
      return Math.min(bottom, l.y1) - Math.max(top, l.y0) >= Math.min(h, rh) * 0.5;
    });
    if (row) row.push(l);
    else rows.push([l]);
  }
  return [...new Set(rows.map((r) => r.sort((a, b) => a.x0 - b.x0).map((x) => x.text.trim()).join(' ')))];
}

// ---------------- camera on / off ----------------

/** How long the camera stays on (not reading) while a card page opened from the Scan tab covers the camera view. */
export const CAMERA_HOLD_MS = 60_000;

export interface CameraInputs {
  /** the camera should be on while the Scan screen shows (see cameraWanted) */
  wanted: boolean;
  /** the app is in front */
  appVisible: boolean;
  /** the Scan screen is showing, covered by a screen opened in the Scan tab (a card page), or away (another tab) */
  where: 'showing' | 'covered' | 'away';
}

/**
 * Whether the camera is kept on while the Scan screen is covered, after the inputs change from `prev` to `next`.
 * Only covering it straight from a running camera view (a card was opened from it) keeps the camera, so Back resumes
 * at once without asking for the camera again. Another tab, the app going to the background or Stop camera end the
 * hold, and it doesn't come back until the Scan screen shows again (no camera starting under a card page).
 */
export function nextCameraHold(prev: CameraInputs, next: CameraInputs, hold: boolean): boolean {
  if (!next.wanted || !next.appVisible || next.where !== 'covered') return false;
  return prev.where === 'showing' && prev.wanted && prev.appVisible ? true : hold;
}

/**
 * Whether the camera should be on once the Scan screen goes from `prev` to `next`: opening the tab follows the setting
 * "Start the camera when I open Scan" (`auto`); while it stays open, only Start camera and Stop camera change it.
 */
export const cameraWanted = (prev: CameraInputs['where'], next: CameraInputs['where'], wanted: boolean, auto: boolean): boolean =>
  prev === 'away' && next !== 'away' ? auto : wanted;

export const cameraRuns = (s: CameraInputs, hold: boolean): boolean => s.wanted && s.appVisible && (s.where === 'showing' || hold);

// ---------------- geometry ----------------

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}
export interface Size {
  w: number;
  h: number;
}

/** A Magic card is 63 × 88 mm. */
export const CARD_RATIO = 63 / 88;
/** The card outline drawn over the camera as a hint: as large as fits, centred, with a margin (bigger card = sharper print). */
export function guideRect(view: Size, margin = 0.05): Rect {
  const maxW = view.w * (1 - 2 * margin);
  const maxH = view.h * (1 - 2 * margin);
  const w = Math.min(maxW, maxH * CARD_RATIO);
  const h = w / CARD_RATIO;
  return { x: (view.w - w) / 2, y: (view.h - h) / 2, w, h };
}

// ---------------- pixels for OCR ----------------

function blurPass(src: Float32Array, dst: Float32Array, w: number, h: number, r: number, horizontal: boolean) {
  const k = 1 / (2 * r + 1);
  const len = horizontal ? w : h;
  const lines = horizontal ? h : w;
  const step = horizontal ? 1 : w;
  const last = len - 1;
  for (let l = 0; l < lines; l++) {
    const start = horizontal ? l * w : l;
    let acc = src[start] * (r + 1);
    for (let i = 1; i <= r; i++) acc += src[start + (i < last ? i : last) * step];
    for (let i = 0; i < len; i++) {
      dst[start + i * step] = acc * k;
      const add = i + r + 1;
      const sub = i - r;
      acc += src[start + (add < last ? add : last) * step] - src[start + (sub > 0 ? sub : 0) * step];
    }
  }
}

/** Box blur, three passes each way (close to a Gaussian with σ ≈ r); edge pixels repeat. */
export function boxBlur3(src: Float32Array, w: number, h: number, r: number): Float32Array {
  const a = Float32Array.from(src);
  const b = new Float32Array(src.length);
  for (let pass = 0; pass < 3; pass++) {
    blurPass(a, b, w, h, r, true);
    blurPass(b, a, w, h, r, false);
  }
  return a;
}

/** Value below which `share` of the pixels fall (0..255 values). */
function percentile(v: Float32Array, share: number): number {
  const hist = new Uint32Array(256);
  for (let i = 0; i < v.length; i++) hist[Math.max(0, Math.min(255, v[i] | 0))]++;
  const want = v.length * share;
  for (let x = 0, acc = 0; x < 256; x++) if ((acc += hist[x]) >= want) return x;
  return 255;
}

/** Whether text in these grey pixels is light on dark (they are mostly dark). */
export function looksInverted(grey: ArrayLike<number>): boolean {
  const v = Float32Array.from(grey);
  const lo = percentile(v, 0.02);
  const hi = percentile(v, 0.98);
  return v.reduce((s, x) => s + x, 0) / Math.max(1, v.length) < lo + Math.max(24, hi - lo) / 2;
}

/**
 * Grey pixels → pixels for OCR: inverted if asked (light text on dark), then divided by a blurred copy, so the name
 * plate, the frame and a gradient turn white and only strokes stay dark, and the contrast stretched.
 */
export function prepPixels(grey: ArrayLike<number>, w: number, h: number, invert: boolean): Uint8ClampedArray {
  const v = Float32Array.from(grey, (x) => (invert ? 255 - x : x));
  const blur = boxBlur3(v, w, h, Math.max(2, Math.round(h / 10)));
  for (let i = 0; i < v.length; i++) v[i] = Math.min(255, (255 * v[i]) / Math.max(1, blur[i]));
  const lo = percentile(v, 0.02);
  const span = Math.max(24, percentile(v, 0.99) - lo);
  return Uint8ClampedArray.from(v, (x) => ((x - lo) * 255) / span);
}

/** A grey picture as a file the text reader takes as it is (PGM). */
export function greyFile(px: ArrayLike<number>, w: number, h: number): Uint8Array {
  const head = new TextEncoder().encode(`P5\n${w} ${h}\n255\n`);
  const out = new Uint8Array(head.length + px.length);
  out.set(head);
  out.set(px, head.length);
  return out;
}
