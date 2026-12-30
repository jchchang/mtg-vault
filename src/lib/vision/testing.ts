/** Drawn cards for the scanner's tests (no real card pictures in the repository). */
import netsData from '../../assets/scan-nets.bin?inline';
import { type Mapping, mapping, mapPoint, type Picture, type Quad } from './picture';

/** the app's networks (nets.bin) */
export const netsFile = (): ArrayBuffer => Uint8Array.from(atob(netsData.slice(netsData.indexOf(',') + 1)), (c) => c.charCodeAt(0)).buffer;

export function random(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Rgb = [number, number, number];
/** The colour of a made-up card at a place on it (millimetres): black border, frame, title bar, art, type line, text box. */
export function drawnCard(seed: number): (x: number, y: number) => Rgb {
  const r = random(seed);
  const colour = (lo: number, hi: number): Rgb => [lo + r() * (hi - lo), lo + r() * (hi - lo), lo + r() * (hi - lo)];
  const frame = colour(60, 210);
  const bar = frame.map((v) => v * 0.35 + 160) as Rgb;
  const sky = colour(20, 235);
  const shapes = Array.from({ length: 9 }, () => ({ x: 5 + r() * 53, y: 10 + r() * 39, a: 3 + r() * 13, b: 3 + r() * 11, c: colour(0, 255) }));
  const lines = Array.from({ length: 8 }, () => 12 + r() * 38);
  return (x, y) => {
    if (x < 3 || x > 60 || y < 3 || y > 82) return [16, 15, 14];
    if (y > 4 && y < 10 && x > 4 && x < 59) return x > 7 && x < 7 + lines[0] && y > 5.8 && y < 8.2 && (x * 1.9) % 2 < 1.2 ? [20, 20, 20] : bar;
    if (y > 10.5 && y < 49 && x > 5 && x < 58) {
      let c = sky;
      for (const s of shapes) if (((x - s.x) / s.a) ** 2 + ((y - s.y) / s.b) ** 2 < 1) c = s.c;
      return c;
    }
    if (y > 49.5 && y < 54.5 && x > 4 && x < 59) return bar;
    if (y > 55 && y < 81 && x > 5 && x < 58) {
      const row = Math.floor((y - 57) / 3);
      return row >= 0 && row < 8 && (y - 57) % 3 < 1.7 && x > 7 && x < 7 + lines[row] && (x * 1.7) % 2 < 1.3 ? [25, 25, 25] : [226, 222, 212];
    }
    return frame;
  };
}

/** draws something on a card: the colour at a place (millimetres), or null where it draws nothing */
export type Paint = (x: number, y: number) => Rgb | null;

/** A shape given by its corners, `size` mm around a place on the card. */
export function shape(points: [number, number][], cx: number, cy: number, size: number, colour: Rgb): Paint {
  return (x, y) => {
    const u = (x - cx) / (size / 2);
    const v = (y - cy) / (size / 2);
    let inside = false;
    for (let i = 0, j = points.length - 1; i < points.length; j = i++) {
      const [a, b] = points[i];
      const [c, d] = points[j];
      if (b > v !== d > v && u < ((c - a) * (v - b)) / (d - b) + a) inside = !inside;
    }
    return inside ? colour : null;
  };
}

/** A camera picture of a drawn card lying at `card` (picture pixels) on a table. */
export function photo(w: number, h: number, card: Quad | null, seed = 1, table: Rgb = [128, 104, 84], light = 1, over: Paint[] = []): Picture {
  const r = random(seed + 1000);
  const plain = drawnCard(seed);
  const c = (x: number, y: number) => {
    for (const p of over) {
      const v = p(x, y);
      if (v) return v;
    }
    return plain(x, y);
  };
  const inv: Mapping | null = card && mapping(card, [0, 0, 63, 0, 63, 88, 0, 88]);
  const d = new Uint8ClampedArray(w * h * 4);
  for (let y = 0, i = 0; y < h; y++)
    for (let x = 0; x < w; x++, i += 4) {
      const [u, v] = inv ? mapPoint(inv, x + 0.5, y + 0.5) : [-1, -1];
      const rgb = u >= 0 && u <= 63 && v >= 0 && v <= 88 ? c(u, v) : table;
      const n = (r() - 0.5) * 8;
      for (let k = 0; k < 3; k++) d[i + k] = rgb[k] * light + n;
      d[i + 3] = 255;
    }
  return { w, h, ch: 4, d };
}

/** The mean distance of four corners from where they should be, as a share of the card's width. */
export function cornerError(q: Quad, want: Quad): number {
  let s = 0;
  for (let i = 0; i < 4; i++) s += Math.hypot(q[2 * i] - want[2 * i], q[2 * i + 1] - want[2 * i + 1]);
  return s / 4 / Math.hypot(want[2] - want[0], want[3] - want[1]);
}
