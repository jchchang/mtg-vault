/**
 * Card scanning rules (pure, no browser APIs): which OCR'd line is the card's name, where the set code and collector
 * number are, when a camera read counts as a new card, and where the name / set lines are on a card.
 * src/lib/ocr.ts runs the OCR; src/screens/ScanScreen.tsx is the camera UI.
 */
import { editDistance, type NameIndex, normalizeForSearch, searchNames } from './fuzzy';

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

// ---------------- set code + collector number ----------------

/** Language codes printed after the set code ("M15 • EN"), plus common misreads of EN. */
const LANGS = new Set(['EN', 'EM', 'EH', 'FN', 'DE', 'FR', 'IT', 'ES', 'SP', 'PT', 'JA', 'JP', 'KO', 'KR', 'RU', 'ZHS', 'ZHT', 'CS', 'CT', 'PH']);
/** characters OCR confuses on the small info line, both ways */
const CONFUSE: Record<string, string[]> = {
  O: ['0', 'D', 'Q'],
  '0': ['O', 'D'],
  D: ['0', 'O'],
  Q: ['O', '0'],
  I: ['1', 'L'],
  L: ['1', 'I'],
  '1': ['I', 'L'],
  S: ['5'],
  '5': ['S'],
  B: ['8'],
  '8': ['B'],
  Z: ['2'],
  '2': ['Z'],
  G: ['6'],
  '6': ['G'],
  T: ['7'],
  '7': ['T'],
};

/** A known set code for an OCR'd token, allowing up to two confused characters ("MIS" → "m15"). */
export function resolveSetCode(token: string, knownSets: ReadonlySet<string>): string | null {
  const t = token.toUpperCase();
  if (t.length < 3 || t.length > 5) return null;
  if (knownSets.has(t.toLowerCase())) return t.toLowerCase();
  let frontier = [t];
  const seen = new Set(frontier);
  for (let round = 0; round < 2; round++) {
    const next: string[] = [];
    for (const v of frontier) {
      for (let i = 0; i < v.length; i++) {
        for (const alt of CONFUSE[v[i]] ?? []) {
          const w = v.slice(0, i) + alt + v.slice(i + 1);
          if (seen.has(w)) continue;
          seen.add(w);
          if (knownSets.has(w.toLowerCase())) return w.toLowerCase();
          next.push(w);
        }
      }
    }
    frontier = next;
  }
  return null;
}

const DIGIT_FIX: Record<string, string> = { O: '0', D: '0', Q: '0', I: '1', L: '1', '|': '1', S: '5', B: '8', Z: '2', G: '6', T: '7' };
/** "O213" → "0213" when a token is mostly digits. */
function fixDigits(tok: string): string {
  const digits = tok.replace(/[^0-9]/g, '').length;
  if (digits < Math.ceil(tok.length * 0.6)) return tok;
  return tok
    .split('')
    .map((c) => DIGIT_FIX[c] ?? c)
    .join('');
}

const stripZeros = (s: string) => s.replace(/^0+(?=\d)/, '');

/** The collector number on one info line: "146/269 R" (2014–2022 sets), "263 U" (Commander sets), "U 0213" (2023+). */
export function findCollectorNumber(line: string): string | null {
  const toks = line
    .toUpperCase()
    .replace(/[^A-Z0-9/|]+/g, ' ')
    .replace(/\s*\/\s*/g, '/')
    .trim()
    .split(' ')
    .filter(Boolean)
    .map((t) => (t.includes('/') ? t.split('/').map(fixDigits).join('/') : t.length >= 2 ? fixDigits(t) : t));
  const joined = toks.join(' ');
  let m = joined.match(/(?:^|\s)(\d{1,4})\/\d{1,4}(?:\s|$)/);
  if (m) return stripZeros(m[1]);
  m = joined.match(/(?:^|\s)[CURMSLTPB] (\d{1,4})(?:\s|$)/);
  if (m) return stripZeros(m[1]);
  m = joined.match(/(?:^|\s)(\d{1,4}) [CURMSLTPB](?:\s|$)/);
  if (m) return stripZeros(m[1]);
  m = joined.match(/(?:^|\s)(\d{3,4})(?:\s|$)/);
  return m ? stripZeros(m[1]) : null;
}

/** What the info lines at the bottom left say (cards printed since mid-2014), before checking the card's printings. */
export interface InfoRead {
  /** set-code candidates as read, upper case, best first: the word before the language code ("C21 • EN") */
  codes: string[];
  /** collector number without leading zeros */
  cn?: string;
}

/** Set-code candidates and the collector number (on the line above the code) from the OCR'd info lines. */
export function readInfoText(raw: string): InfoRead {
  const lines = raw
    .toUpperCase()
    .split(/\n+/)
    .map((l) => l.trim())
    .filter(Boolean);
  const codes: string[] = [];
  let codeLine = -1;
  let codeTok = '';
  lines.forEach((line, i) => {
    const toks = line.split(/[^A-Z0-9]+/).filter(Boolean);
    toks.forEach((t, k) => {
      // "C21 • EN", or the dot lost and the words run together: "C21EN"
      const code = LANGS.has(toks[k + 1] ?? '') ? t : t.length >= 5 && LANGS.has(t.slice(-2)) ? t.slice(0, -2) : '';
      if (code.length < 3 || code.length > 5 || codes.includes(code)) return;
      codes.push(code);
      if (codeLine < 0) {
        codeLine = i;
        codeTok = t;
      }
    });
  });
  if (codeLine < 0) return { codes };
  // the number is on the line above the code; the part of the code line before the code is checked next
  const toks = lines[codeLine].split(/[^A-Z0-9]+/).filter(Boolean);
  const cut = toks.indexOf(codeTok);
  for (const line of [lines[codeLine - 1], cut > 0 ? toks.slice(0, cut).join(' ') : undefined, lines[codeLine - 2]]) {
    const cn = line ? findCollectorNumber(line) : null;
    if (cn) return { codes, cn };
  }
  return { codes };
}

export interface CollectorInfo {
  /** Scryfall set code, lower case */
  set?: string;
  /** collector number without leading zeros */
  cn?: string;
}

/** The info lines checked against the known set codes (allowing confused characters): "MIS • EN" → m15. */
export function parseCollectorInfo(raw: string, knownSets: ReadonlySet<string>): CollectorInfo {
  const r = readInfoText(raw);
  for (const c of r.codes) {
    const set = resolveSetCode(c, knownSets);
    if (set) return r.cn ? { set, cn: r.cn } : { set };
  }
  return {};
}

/** pairs of characters OCR mixes up on the small info line */
const CONFUSABLE = new Set(
  ['O0', 'OD', 'D0', 'OQ', 'Q0', 'I1', 'L1', 'IL', 'S5', 'B8', 'BE', 'Z2', 'G6', 'CG', 'T7', 'UV', 'MN', 'HN', 'KX', 'PR', 'EF', 'B3', 'A4'].flatMap((p) => [p, p[1] + p[0]]),
);

/**
 * How far a read set code is from a real one: 0 same; each easily confused character 0.5 ("MIS" → M15 = 1), any other
 * changed character 1; more than 1.5 in total, or a different length by more than one, = 9.
 */
export function codeDistance(read: string, set: string): number {
  const a = read.toUpperCase();
  const b = set.toUpperCase();
  if (a === b) return 0;
  if (a.length === b.length) {
    let d = 0;
    for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) d += CONFUSABLE.has(a[i] + b[i]) ? 0.5 : 1;
    return d <= 1.5 ? d : 9;
  }
  return Math.abs(a.length - b.length) === 1 && editDistance(a, b, 1) <= 1 ? 1 : 9;
}

const normCn = (s: string) => s.toLowerCase().replace(/^0+(?=\d)/, '');
const cnNum = (s: string) => Number.parseInt(s.replace(/\D/g, ''), 10);

export interface PrintingRef {
  set: string;
  collector_number: string;
}

/**
 * The printing the info line points to, among the card's own printings (once the name is known only a few sets are
 * possible, so one misread character in the code is fine): set code and number agreeing → 'printing'; only one of
 * them → 'partial' (shown as "check the printing").
 */
export function pickPrinting<T extends PrintingRef>(prints: readonly T[], info: InfoRead): { print: T; how: 'printing' | 'partial' } | null {
  if (!prints.length || (!info.codes.length && !info.cn)) return null;
  const cn = info.cn ? normCn(info.cn) : null;
  const scored = prints.map((p) => ({
    p,
    set: info.codes.length ? Math.min(...info.codes.map((c) => codeDistance(c, p.set))) : 9,
    cn: cn != null && normCn(p.collector_number) === cn,
  }));
  // 1) code (at most one edit) and number
  const both = scored.filter((c) => c.cn && c.set <= 1).sort((a, b) => a.set - b.set);
  if (both.length) return { print: both[0].p, how: 'printing' };
  // in one set without the number: the printing nearest to the number read, else the lowest number (the regular frame)
  const target = cn ? cnNum(cn) : 0;
  const nearest = (list: typeof scored) => [...list].sort((a, b) => Math.abs(cnNum(a.p.collector_number) - target) - Math.abs(cnNum(b.p.collector_number) - target))[0].p;
  // 2) exact code
  const inSet = scored.filter((c) => c.set === 0);
  if (inSet.length) return { print: nearest(inSet), how: 'partial' };
  // 3) number only, when no other printing has it
  const withCn = scored.filter((c) => c.cn);
  if (withCn.length === 1) return { print: withCn[0].p, how: 'partial' };
  // 4) a code one easily confused character off, when only one set fits
  const near = scored.filter((c) => c.set <= 0.5);
  if (near.length && new Set(near.map((c) => c.p.set)).size === 1) return { print: nearest(near), how: 'partial' };
  return null;
}

// ---------------- when a camera read is a new card ----------------

export interface ScanGuard {
  /** the card added last; it isn't added again until it has left the camera */
  last: string | null;
  /** a name seen once, waiting for a second read */
  pending: string | null;
  /** reads in a row without a card name (the card was taken away) */
  misses: number;
}
export const NEW_GUARD: ScanGuard = { last: null, pending: null, misses: 0 };
/** a read this good is added at once; others need the same name twice in a row */
export const SURE_SCORE = 0.97;
/** reads without a name in a row that mean the card left the camera */
export const MISSES_TO_CLEAR = 2;

/**
 * Feeds one camera read (null = no name read); `add` = this is a new card to put on the Scanned list.
 * A long name read exactly is added at once; anything else needs the same name twice in a row (a card sliding into
 * view can show part of its name, and a few short names are also words).
 */
export function guardStep(g: ScanGuard, read: Pick<NameMatch, 'name' | 'score'> | null): { guard: ScanGuard; add: boolean } {
  if (!read) {
    const misses = g.misses + 1;
    return { guard: misses >= MISSES_TO_CLEAR ? { ...NEW_GUARD, misses } : { ...g, misses }, add: false };
  }
  if (read.name === g.last) return { guard: { ...g, pending: null, misses: 0 }, add: false };
  const sure = read.score >= SURE_SCORE && letters(normalizeForSearch(read.name.split(' // ')[0])) >= 8;
  if (sure || g.pending === read.name) return { guard: { last: read.name, pending: null, misses: 0 }, add: true };
  return { guard: { ...g, pending: read.name, misses: 0 }, add: false };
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
/** Where to read on a card, as fractions of its width / height. Generous, so a card held a bit off still reads. */
export const TITLE_BAND: Rect = { x: -0.02, y: -0.03, w: 1.04, h: 0.2 };
export const INFO_BAND: Rect = { x: -0.03, y: 0.885, w: 0.62, h: 0.14 };

export function band(card: Rect, b: Rect): Rect {
  return { x: card.x + b.x * card.w, y: card.y + b.y * card.h, w: b.w * card.w, h: b.h * card.h };
}

export function clampRect(r: Rect, size: Size): Rect {
  const x = Math.max(0, Math.min(r.x, size.w));
  const y = Math.max(0, Math.min(r.y, size.h));
  return { x, y, w: Math.max(0, Math.min(r.x + r.w, size.w) - x), h: Math.max(0, Math.min(r.y + r.h, size.h) - y) };
}

/** The card outline drawn over the camera: as large as fits, centred, with a margin (bigger card = sharper text). */
export function guideRect(view: Size, margin = 0.05): Rect {
  const maxW = view.w * (1 - 2 * margin);
  const maxH = view.h * (1 - 2 * margin);
  const w = Math.min(maxW, maxH * CARD_RATIO);
  const h = w / CARD_RATIO;
  return { x: (view.w - w) / 2, y: (view.h - h) / 2, w, h };
}

/** Maps a rect on a `object-fit: cover` video element (CSS pixels) to the video's own pixels. */
export function viewToSource(r: Rect, view: Size, src: Size): Rect {
  const scale = Math.max(view.w / src.w, view.h / src.h);
  const ox = (view.w - src.w * scale) / 2;
  const oy = (view.h - src.h * scale) / 2;
  return { x: (r.x - ox) / scale, y: (r.y - oy) / scale, w: r.w / scale, h: r.h / scale };
}

/** The largest card-shaped rect centred in an image (a photo of one card, roughly filling the picture). */
export function centredCard(size: Size): Rect {
  return guideRect(size, 0);
}

// ---------------- frame checks (camera) ----------------

/** Mean absolute difference of two same-size greyscale thumbnails (0..255): how much the picture moved. */
export function meanAbsDiff(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length || !a.length) return 255;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
  return s / a.length;
}

/** Standard deviation of a greyscale thumbnail (0..~128): near 0 = an empty, even surface (no card). */
export function stdDev(a: ArrayLike<number>): number {
  if (!a.length) return 0;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i];
  const mean = s / a.length;
  let v = 0;
  for (let i = 0; i < a.length; i++) v += (a[i] - mean) ** 2;
  return Math.sqrt(v / a.length);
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

/** Whether text in these grey pixels is light on dark (mostly dark below `sampleFrom`, a 0..1 share of the height). */
export function looksInverted(grey: ArrayLike<number>, w: number, h: number, sampleFrom = 0): boolean {
  const v = Float32Array.from(grey);
  const lo = percentile(v, 0.02);
  const hi = percentile(v, 0.98);
  let sum = 0;
  const from = Math.floor(sampleFrom * h) * w;
  for (let j = from; j < v.length; j++) sum += v[j];
  return sum / Math.max(1, v.length - from) < lo + Math.max(24, hi - lo) / 2;
}

/**
 * Grey pixels → pixels for OCR: inverted if asked (light text on dark), "flattened" if asked — divided by a blurred
 * copy, so large even areas (the table, the black border, the name plate) turn white and only strokes stay dark, which
 * keeps Tesseract from mistaking the dark surroundings for text — then the contrast is stretched.
 */
export function prepPixels(grey: ArrayLike<number>, w: number, h: number, opts: { invert: boolean; flatten: boolean }): Uint8ClampedArray {
  const v = Float32Array.from(grey);
  if (opts.invert) for (let i = 0; i < v.length; i++) v[i] = 255 - v[i];
  if (opts.flatten) {
    const blur = boxBlur3(v, w, h, Math.max(2, Math.round(h / 21)));
    for (let i = 0; i < v.length; i++) v[i] = Math.min(255, (255 * v[i]) / Math.max(1, blur[i]));
  }
  const lo = percentile(v, 0.02);
  const hi = percentile(v, opts.flatten ? 0.99 : 0.98);
  const span = Math.max(24, hi - lo);
  const out = new Uint8ClampedArray(v.length);
  for (let i = 0; i < v.length; i++) out[i] = ((v[i] - lo) * 255) / span;
  return out;
}
