/**
 * Reads the title of a card as text, for the few cards whose picture isn't clear: Tesseract.js (Apache-2.0) in a web
 * worker. The WebAssembly core and the English model are served from this site (vite.config.ts copies them to
 * /ocr/<version>/ at build time); they download once, the first time a title has to be read (about 4 MB + 3 MB), and
 * pictures never leave the device.
 */
import type { Worker as TessWorker } from 'tesseract.js';
import type { NameIndex } from './fuzzy';
import { bestTitle, greyFile, looksInverted, type OcrLine, prepPixels, sureName, titleCandidates } from './scan';
import { TITLE_H, TITLE_W } from './vision/read';
import type { Words } from './vision/session';

let workerP: Promise<TessWorker> | null = null;
let stopTimer: ReturnType<typeof setTimeout> | undefined;

/** Absolute URL of the self-hosted OCR files (the worker runs from a blob: URL, so relative paths would not resolve). */
export function ocrBaseUrl(): string {
  return new URL(`${import.meta.env.BASE_URL}ocr/${__OCR_VERSION__}`, location.href).href;
}

/** Starts the OCR worker, or returns the running one. */
export function loadOcr(): Promise<TessWorker> {
  clearTimeout(stopTimer);
  if (!workerP) {
    const p = (async () => {
      const T = await import('tesseract.js');
      const base = ocrBaseUrl();
      const w = await T.createWorker('eng', T.OEM.LSTM_ONLY, { workerPath: `${base}/worker.min.js`, corePath: base, langPath: base, errorHandler: () => undefined });
      // a block of text at a fixed resolution; Tesseract's diagnostics ("Detected 30 diacritics"…) go nowhere instead of the console
      await w.setParameters({ tessedit_pageseg_mode: T.PSM.SINGLE_BLOCK, user_defined_dpi: '300', debug_file: '/dev/null' } as never);
      return w;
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

/** Text lines with their boxes. */
async function readLines(picture: Uint8Array): Promise<OcrLine[]> {
  const w = await loadOcr();
  const { data } = await w.recognize(picture as never, {}, { text: true, blocks: true });
  return (data.blocks ?? []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines.map((l) => ({ text: l.text.trim(), ...l.bbox })))).filter((l) => l.text);
}

/**
 * The card's name from its title line, cut out and straightened by the scanner (titleStrip in vision/read.ts). Read as
 * dark text on light or the other way round, whichever it looks like, then the other way.
 * (On simulated camera pictures it finds 88% of the names, 70% on bad ones, and hardly ever a wrong one.)
 */
export async function readTitle(strip: Uint8Array, index: NameIndex): Promise<Words | null> {
  const light = looksInverted(strip);
  for (const invert of [light, !light]) {
    const name = bestTitle(index, titleCandidates(await readLines(greyFile(prepPixels(strip, TITLE_W, TITLE_H, invert), TITLE_W, TITLE_H))));
    if (name) return { name: name.name, sure: sureName(name) };
  }
  return null;
}
