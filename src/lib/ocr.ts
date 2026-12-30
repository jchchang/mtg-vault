/**
 * On-device text recognition for the Scan tab: Tesseract.js (Apache-2.0) in a web worker. The WebAssembly core and the
 * English model are served from this site (vite.config.ts copies them to /ocr/<version>/ at build time); they download
 * once, the first time the scanner starts (about 4 MB + 3 MB), and pictures never leave the device.
 */
import type { Worker as TessWorker } from 'tesseract.js';
import type { NameIndex } from './fuzzy';
import {
  band,
  bestTitle,
  centredCard,
  clampRect,
  INFO_BAND,
  type InfoRead,
  looksInverted,
  type NameMatch,
  type OcrLine,
  prepPixels,
  type Rect,
  readInfoText,
  type Size,
  TITLE_BAND,
  titleCandidates,
} from './scan';

export interface OcrStatus {
  status: string;
  progress: number;
}
type Listener = (s: OcrStatus) => void;

const listeners = new Set<Listener>();
let workerP: Promise<TessWorker> | null = null;
let stopTimer: ReturnType<typeof setTimeout> | undefined;
let PSM_SPARSE = '11';
let PSM_BLOCK = '6';

/** Absolute URL of the self-hosted OCR files (the worker runs from a blob: URL, so relative paths would not resolve). */
export function ocrBaseUrl(): string {
  return new URL(`${import.meta.env.BASE_URL}ocr/${__OCR_VERSION__}`, location.href).href;
}

/** Progress while the core and the model download / start ("loading language traineddata", 0..1). */
export function onOcrStatus(l: Listener): () => void {
  listeners.add(l);
  return () => listeners.delete(l);
}

/** Starts the OCR worker, or returns the running one. */
export function loadOcr(): Promise<TessWorker> {
  clearTimeout(stopTimer);
  if (!workerP) {
    const p = (async () => {
      const T = await import('tesseract.js');
      PSM_SPARSE = T.PSM.SPARSE_TEXT;
      PSM_BLOCK = T.PSM.SINGLE_BLOCK;
      const base = ocrBaseUrl();
      return T.createWorker('eng', T.OEM.LSTM_ONLY, {
        workerPath: `${base}/worker.min.js`,
        corePath: base,
        langPath: base,
        logger: (m: { status: string; progress: number }) => listeners.forEach((l) => l({ status: m.status, progress: m.progress })),
        errorHandler: () => undefined,
      });
    })();
    workerP = p;
    p.catch(() => {
      if (workerP === p) workerP = null;
    });
  }
  return workerP;
}

/** Frees the worker's memory (~100 MB) a while after the Scan tab was left; loadOcr() cancels it. */
export function stopOcrSoon(ms = 60_000) {
  clearTimeout(stopTimer);
  stopTimer = setTimeout(() => {
    const p = workerP;
    workerP = null;
    void p?.then((w) => w.terminate()).catch(() => undefined);
  }, ms);
}

// ---------------- images ----------------

type Source = CanvasImageSource;

function canvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(w));
  c.height = Math.max(1, Math.round(h));
  const ctx = c.getContext('2d', { willReadFrequently: true })!;
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  return [c, ctx];
}

/**
 * Crops `r` (source pixels) out of `src`, scales it to `height` px and prepares it for OCR (see prepPixels).
 * `invert`: true / false, or 'auto' = invert when the text looks light on dark (the set line is white on the black
 * border); `sampleFrom` (0..1) ignores the top of the crop for that decision.
 */
export function prepareCrop(
  src: Source,
  size: Size,
  r: Rect,
  height: number,
  opts: { invert?: boolean | 'auto'; sampleFrom?: number; flatten?: boolean } = {},
): HTMLCanvasElement | null {
  const c = clampRect(r, size);
  if (c.w < 16 || c.h < 8) return null;
  let h = height;
  let w = (c.w * h) / c.h;
  if (w > 2000) {
    w = 2000;
    h = (c.h * w) / c.w;
  }
  const [out, ctx] = canvas(w, h);
  ctx.drawImage(src, c.x, c.y, c.w, c.h, 0, 0, out.width, out.height);
  const img = ctx.getImageData(0, 0, out.width, out.height);
  const d = img.data;
  const n = out.width * out.height;
  const grey = new Uint8Array(n);
  for (let i = 0, j = 0; j < n; i += 4, j++) grey[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
  const invert = opts.invert === 'auto' || opts.invert == null ? looksInverted(grey, out.width, out.height, opts.sampleFrom ?? 0) : opts.invert;
  const px = prepPixels(grey, out.width, out.height, { invert, flatten: !!opts.flatten });
  for (let i = 0, j = 0; j < n; i += 4, j++) {
    d[i] = d[i + 1] = d[i + 2] = px[j];
    d[i + 3] = 255;
  }
  ctx.putImageData(img, 0, 0);
  return out;
}

let thumbCtx: CanvasRenderingContext2D | null = null;
/** 24 × 34 greyscale thumbnail of the card area (motion and empty-frame checks, several times a second). */
export function thumbnail(src: Source, size: Size, card: Rect): Uint8Array {
  const ctx = (thumbCtx ??= canvas(24, 34)[1]);
  const r = clampRect(card, size);
  if (r.w < 2 || r.h < 2) return new Uint8Array(24 * 34);
  ctx.drawImage(src, r.x, r.y, r.w, r.h, 0, 0, 24, 34);
  const d = ctx.getImageData(0, 0, 24, 34).data;
  const out = new Uint8Array(24 * 34);
  for (let i = 0, j = 0; j < out.length; i += 4, j++) out[j] = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
  return out;
}

/**
 * Copies the card area (plus the margins the read bands reach into) out of a live video frame, so the name and the set
 * line are read from the same picture. The copy is at most 1400 px tall.
 */
export function snapshot(src: Source, size: Size, card: Rect): { canvas: HTMLCanvasElement; size: Size; card: Rect } {
  const pad = { x: card.w * 0.06, y: card.h * 0.05 };
  const area = clampRect({ x: card.x - pad.x, y: card.y - pad.y, w: card.w + 2 * pad.x, h: card.h + 2 * pad.y }, size);
  const scale = Math.min(1, 1400 / Math.max(1, area.h));
  const [c, ctx] = canvas(area.w * scale, area.h * scale);
  ctx.drawImage(src, area.x, area.y, area.w, area.h, 0, 0, c.width, c.height);
  return {
    canvas: c,
    size: { w: c.width, h: c.height },
    card: { x: (card.x - area.x) * scale, y: (card.y - area.y) * scale, w: card.w * scale, h: card.h * scale },
  };
}

// ---------------- reading ----------------

const INFO_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789/•*.- ';
/** name band height for OCR (px): the name ends up ~35 px tall */
const TITLE_PX = 320;
/** set-line band height (px) */
const INFO_PX = 400;

/** OCR lines with their boxes. `block` reads a block of text (PSM 6); `sparse` finds text anywhere (PSM 11). */
async function ocrLines(img: HTMLCanvasElement, mode: 'sparse' | 'block', whitelist = ''): Promise<OcrLine[]> {
  const w = await loadOcr();
  // a fixed resolution, and Tesseract's diagnostics ("Detected 30 diacritics"…) sent nowhere instead of the console
  await w.setParameters({
    tessedit_pageseg_mode: (mode === 'sparse' ? PSM_SPARSE : PSM_BLOCK) as never,
    tessedit_char_whitelist: whitelist,
    user_defined_dpi: '300',
    debug_file: '/dev/null',
  } as never);
  const { data } = await w.recognize(img, {}, { text: true, blocks: true });
  const lines = (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.map((l) => ({ text: l.text.trim(), ...l.bbox }))));
  if (lines.length) return lines.filter((l) => l.text);
  return data.text
    .split('\n')
    .map((t, i) => ({ text: t.trim(), x0: 0, y0: i * 10, x1: 1, y1: i * 10 + 9 }))
    .filter((l) => l.text);
}

export interface TitleRead {
  name: NameMatch | null;
  lines: string[];
}

/**
 * The card name, read from the title bar of the card at `card` (source pixels): the flattened band as sparse text,
 * then as a block; `thorough` (shutter button, photos) also tries it inverted (light text on a dark title bar).
 * (Measured on 68 cards from 34 sets with e2e/scan-bench.mjs; this order read the most names.)
 */
export async function readTitle(src: Source, size: Size, card: Rect, index: NameIndex, opts: { thorough?: boolean } = {}): Promise<TitleRead> {
  const r = band(card, TITLE_BAND);
  const img = prepareCrop(src, size, r, TITLE_PX, { invert: false, flatten: true });
  if (!img) return { name: null, lines: [] };
  let lines: string[] = [];
  const passes: [HTMLCanvasElement | null, 'block' | 'sparse'][] = [
    [img, 'sparse'],
    [img, 'block'],
  ];
  if (opts.thorough) passes.push([prepareCrop(src, size, r, TITLE_PX, { invert: true, flatten: true }), 'sparse']);
  for (const [pic, mode] of passes) {
    if (!pic) continue;
    lines = titleCandidates(await ocrLines(pic, mode));
    const name = bestTitle(index, lines);
    if (name) return { name, lines };
  }
  return { name: null, lines };
}

/** Set code and collector number from the info lines at the bottom left (cards printed since mid-2014). */
export async function readInfo(src: Source, size: Size, card: Rect): Promise<{ info: InfoRead; text: string }> {
  const r = band(card, INFO_BAND);
  let best: { info: InfoRead; text: string } = { info: { codes: [] }, text: '' };
  // usually white on the black border: inverted first, then as it is
  for (const invert of [true, false]) {
    const pic = prepareCrop(src, size, r, INFO_PX, { invert, flatten: true });
    if (!pic) return best;
    const text = (await ocrLines(pic, 'block', INFO_CHARS)).map((l) => l.text).join('\n');
    const info = readInfoText(text);
    if (info.codes.length && info.cn) return { info, text };
    if (info.codes.length + (info.cn ? 1 : 0) > best.info.codes.length + (best.info.cn ? 1 : 0)) best = { info, text };
  }
  return best;
}

export interface PhotoRead {
  name: NameMatch | null;
  info: InfoRead;
}

async function loadImage(file: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode(); // drawn upright: browsers apply the photo's EXIF rotation
    return img;
  } finally {
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }
}

function rotated(src: HTMLCanvasElement, quarterTurns: 1 | 3): HTMLCanvasElement {
  const [c, ctx] = canvas(src.height, src.width);
  ctx.translate(c.width / 2, c.height / 2);
  ctx.rotate((quarterTurns * Math.PI) / 2);
  ctx.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

/** Card outlines to try on a photo: filling the picture, or smaller (a card lying on a table), centred. */
function photoGuesses(size: Size): Rect[] {
  const full = centredCard(size);
  return [1, 0.86, 0.72].map((k) => ({ x: full.x + (full.w * (1 - k)) / 2, y: full.y + (full.h * (1 - k)) / 2, w: full.w * k, h: full.h * k }));
}

/**
 * Reads a photo of one card, upright and roughly centred: tries a few card sizes for the name, then reads the set line
 * on the outline that found the name (and on the others until one gives a set code and number, since a too-large
 * outline can still find the name but misses the set line). A landscape photo is also tried turned sideways.
 * (Reading all the text in the picture finds rules text, flavor text and the copyright line, which match other names.)
 */
export async function readPhoto(file: Blob, index: NameIndex): Promise<PhotoRead> {
  const img = await loadImage(file);
  const scale = Math.min(1, 1800 / Math.max(img.naturalWidth, img.naturalHeight));
  const [base, ctx] = canvas(img.naturalWidth * scale, img.naturalHeight * scale);
  ctx.drawImage(img, 0, 0, base.width, base.height);
  const pictures = base.width > base.height * 1.15 ? [base, rotated(base, 1), rotated(base, 3)] : [base];
  for (const pic of pictures) {
    const size = { w: pic.width, h: pic.height };
    const guesses = photoGuesses(size);
    let best: { name: NameMatch; at: number } | null = null;
    for (let i = 0; i < guesses.length; i++) {
      const t = await readTitle(pic, size, guesses[i], index, { thorough: true });
      if (t.name && (!best || t.name.score > best.name.score)) best = { name: t.name, at: i };
      if (best && best.name.score >= 0.97) break;
    }
    if (!best) continue;
    let info: InfoRead = { codes: [] };
    for (const i of [best.at, ...guesses.keys()].filter((v, k, a) => a.indexOf(v) === k)) {
      const r = (await readInfo(pic, size, guesses[i])).info;
      if (r.codes.length + (r.cn ? 1 : 0) > info.codes.length + (info.cn ? 1 : 0)) info = r;
      if (info.codes.length && info.cn) break;
    }
    return { name: best.name, info };
  }
  return { name: null, info: { codes: [] } };
}
