/**
 * The scanner as the app uses it: a background worker with the networks and the card table (scan-worker.ts), and the
 * part of the camera picture it gets.
 */
import netsUrl from '../../assets/scan-nets.bin?url';
import { idbGet, idbSet } from '../idb';
import type { CardRead, ReadOptions } from './read';

export type ToWorker = { t: 'open'; nets: ArrayBuffer; table: ArrayBuffer } | { t: 'read'; id: number; w: number; h: number; px: ArrayBuffer; opts: ReadOptions };
export type FromWorker = { t: 'open' } | { t: 'read'; id: number; read: CardRead; ms: number; px: ArrayBuffer } | { t: 'error'; id: number | null; message: string };

/** pixels: red, green, blue and opacity, one byte each */
export interface Shot {
  w: number;
  h: number;
  px: ArrayBuffer;
}

export class Scanner {
  /** how long the last read took (ms) */
  ms = 0;
  private waiting = new Map<number, { ok: (r: CardRead) => void; no: (e: Error) => void }>();
  private next = 1;
  private broken: Error | null = null;

  private constructor(private worker: Worker) {}

  static open(worker: Worker, nets: ArrayBuffer, table: ArrayBuffer): Promise<Scanner> {
    return new Promise((resolve, reject) => {
      const s = new Scanner(worker);
      worker.onmessage = (e: MessageEvent<FromWorker>) => {
        const m = e.data;
        if (m.t === 'open') return resolve(s);
        if (m.id === null) {
          s.close();
          return reject(new Error(m.t === 'error' ? m.message : 'scanner'));
        }
        const w = s.waiting.get(m.id);
        s.waiting.delete(m.id);
        if (m.t === 'error') return w?.no(new Error(m.message));
        s.ms = m.ms;
        w?.ok(m.read);
      };
      worker.onerror = (e) => {
        const err = new Error(e.message || 'The scanner stopped');
        s.close(err);
        reject(err);
      };
      worker.postMessage({ t: 'open', nets, table } satisfies ToWorker, [nets, table]);
    });
  }

  /** Reads one picture (its memory moves to the worker). */
  read(p: Shot, opts: ReadOptions = {}): Promise<CardRead> {
    if (this.broken) return Promise.reject(this.broken);
    const id = this.next++;
    return new Promise((ok, no) => {
      this.waiting.set(id, { ok, no });
      this.worker.postMessage({ t: 'read', id, w: p.w, h: p.h, px: p.px, opts } satisfies ToWorker, [p.px]);
    });
  }

  close(why = new Error('The scanner is closed')) {
    this.broken ??= why;
    this.worker.terminate();
    for (const w of this.waiting.values()) w.no(why);
    this.waiting.clear();
  }

  get closed(): boolean {
    return !!this.broken;
  }
}

// ---------------- the files it needs ----------------

const TABLE_KEY = 'data:scan';
/** the table is this old at most; a card it doesn't know makes it look for a newer one after a day */
const TABLE_MAX_AGE = 7 * 86400e3;
const TABLE_RETRY_AGE = 86400e3;

/** Unpacks gzip data. Some servers unpack it on the way; then it is taken as it is. */
export async function unzip(file: ArrayBuffer): Promise<ArrayBuffer> {
  const [a, b] = new Uint8Array(file, 0, Math.min(2, file.byteLength));
  if (a !== 0x1f || b !== 0x8b) return file;
  return new Response(new Blob([file]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
}

async function download(url: string, progress?: (share: number) => void): Promise<ArrayBuffer> {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) throw new Error(`${res.status} ${url}`);
  const total = Number(res.headers.get('content-length'));
  if (!progress || !total || !res.body) return res.arrayBuffer();
  const parts: Uint8Array[] = [];
  let n = 0;
  for (const reader = res.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    parts.push(value);
    progress(Math.min(1, (n += value.length) / total));
  }
  return new Blob(parts as BlobPart[]).arrayBuffer();
}

/** The card table: this device's copy, or a new one when that is missing or too old (an old one is better than none). */
async function loadTable(maxAge: number, progress?: (share: number) => void): Promise<{ file: ArrayBuffer; at: number }> {
  const hit = await idbGet<ArrayBuffer>(TABLE_KEY);
  if (hit && Date.now() - hit.t < maxAge) return { file: hit.v, at: hit.t };
  try {
    const file = await unzip(await download(`${import.meta.env.BASE_URL}data/scan.bin.gz`, progress));
    await idbSet(TABLE_KEY, file);
    return { file, at: Date.now() };
  } catch (e) {
    if (hit) return { file: hit.v, at: hit.t };
    throw e;
  }
}

let current: Promise<Scanner> | null = null;
let tableAt = 0;
let stopTimer: ReturnType<typeof setTimeout> | undefined;

/** Starts the scanner, or returns the running one. */
export function loadScanner(progress?: (share: number) => void): Promise<Scanner> {
  clearTimeout(stopTimer);
  if (!current) {
    const p = open(TABLE_MAX_AGE, progress);
    current = p;
    p.catch(() => {
      if (current === p) current = null;
    });
  }
  return current.then((s) => {
    if (!s.closed) return s;
    current = null; // it crashed: start a new one
    return loadScanner(progress);
  });
}

async function open(maxAge: number, progress?: (share: number) => void): Promise<Scanner> {
  const [nets, table] = await Promise.all([download(netsUrl), loadTable(maxAge, progress)]);
  tableAt = table.at;
  try {
    return await Scanner.open(new Worker(new URL('./scan-worker.ts', import.meta.url), { type: 'module' }), nets, table.file);
  } catch (e) {
    // a damaged copy of the table: get it anew, once
    if (maxAge === 0) throw e;
    return open(0, progress);
  }
}

/** A card the table doesn't know was seen: get a newer table if there may be one. Returns the scanner with it, or null. */
export async function refreshScanner(): Promise<Scanner | null> {
  if (!current || Date.now() - tableAt < TABLE_RETRY_AGE) return null;
  const old = current;
  const before = tableAt;
  tableAt = Date.now(); // ask once a day, also when it fails
  const s = await open(TABLE_RETRY_AGE).catch(() => null);
  if (!s) return null;
  if (tableAt <= before || current !== old) {
    s.close();
    return null;
  }
  current = Promise.resolve(s);
  setTimeout(() => void old.then((o) => o.close()), 5000); // after the picture it may be reading
  return s;
}

/** Frees the scanner's memory a while after the Scan tab was left; loadScanner() cancels it. */
export function stopScannerSoon(ms = 60_000) {
  clearTimeout(stopTimer);
  stopTimer = setTimeout(() => {
    const p = current;
    current = null;
    void p?.then((s) => s.close()).catch(() => undefined);
  }, ms);
}

// ---------------- the camera picture ----------------

/** wide enough for the smallest print; more only costs time */
const MAX_W = 1200;

/**
 * The part of the camera picture to read: what the camera box shows (object-fit: cover), made higher up to 4:3, as a
 * card held a bit too high or low is still in the picture there.
 */
export function frameArea(view: { w: number; h: number }, src: { w: number; h: number }): { x: number; y: number; w: number; h: number; scale: number } {
  const k = Math.max(view.w / src.w, view.h / src.h);
  const w = Math.min(src.w, view.w / k);
  const h = Math.min(src.h, Math.max(view.h / k, (w * 4) / 3));
  return { x: (src.w - w) / 2, y: (src.h - h) / 2, w, h, scale: Math.min(1, MAX_W / w) };
}

/** Places in the picture that was read (x, y, x, y …) → where the camera box shows them. */
export function onView(points: readonly number[], a: { x: number; y: number; scale: number }, view: { w: number; h: number }, src: { w: number; h: number }): number[] {
  const k = Math.max(view.w / src.w, view.h / src.h);
  return points.map((v, i) => (i % 2 ? (a.y + v / a.scale - src.h / 2) * k + view.h / 2 : (a.x + v / a.scale - src.w / 2) * k + view.w / 2));
}

let canvas: CanvasRenderingContext2D | null = null;
/** Copies a part of a video or image into memory. */
export function grab(src: CanvasImageSource, a: { x: number; y: number; w: number; h: number; scale: number }): Shot {
  const w = Math.round(a.w * a.scale);
  const h = Math.round(a.h * a.scale);
  canvas ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  if (canvas.canvas.width !== w || canvas.canvas.height !== h) {
    canvas.canvas.width = w;
    canvas.canvas.height = h;
  }
  canvas.drawImage(src, a.x, a.y, a.w, a.h, 0, 0, w, h);
  return { w, h, px: canvas.getImageData(0, 0, w, h).data.buffer as ArrayBuffer };
}
