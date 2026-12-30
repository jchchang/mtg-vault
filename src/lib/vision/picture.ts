/**
 * Pieces of a camera picture: the card is seen at an angle and may lie anywhere, so everything the scanner looks at
 * (the whole card, the set line, the set symbol) is cut out through a perspective mapping and comes out straight, at the
 * size the next step needs.
 * (No runtime imports: the daily data build loads this file directly in Node.)
 */

/** Interleaved pixels, 3 or 4 bytes each (red, green, blue, and maybe opacity). */
export interface Picture {
  w: number;
  h: number;
  ch: 3 | 4;
  d: Uint8Array | Uint8ClampedArray;
}

/** Four corners in picture pixels: x, y of the top left, top right, bottom right and bottom left one. */
export type Quad = readonly number[];
/** A perspective mapping: 3 × 3 matrix, row by row. */
export type Mapping = readonly number[];

/** A Magic card in millimetres. */
export const CARD_W = 63;
export const CARD_H = 88;

/** The mapping that takes the corners `from` to the corners `to`. */
export function mapping(from: Quad, to: Quad): Mapping {
  // 8 equations for the 8 unknowns (the last one is 1), solved by elimination
  const m: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const [x, y, u, v] = [from[2 * i], from[2 * i + 1], to[2 * i], to[2 * i + 1]];
    m.push([x, y, 1, 0, 0, 0, -u * x, -u * y, u], [0, 0, 0, x, y, 1, -v * x, -v * y, v]);
  }
  for (let c = 0; c < 8; c++) {
    let p = c;
    for (let r = c + 1; r < 8; r++) if (Math.abs(m[r][c]) > Math.abs(m[p][c])) p = r;
    [m[c], m[p]] = [m[p], m[c]];
    const d = m[c][c] || 1e-12;
    for (let k = c; k < 9; k++) m[c][k] /= d;
    for (let r = 0; r < 8; r++) {
      if (r === c) continue;
      const f = m[r][c];
      if (f) for (let k = c; k < 9; k++) m[r][k] -= f * m[c][k];
    }
  }
  return [...m.map((r) => r[8]), 1];
}

export function mapPoint(m: Mapping, x: number, y: number): [number, number] {
  const w = m[6] * x + m[7] * y + m[8];
  return [(m[0] * x + m[1] * y + m[2]) / w, (m[3] * x + m[4] * y + m[5]) / w];
}

const rect = (x0: number, y0: number, x1: number, y1: number): Quad => [x0, y0, x1, y0, x1, y1, x0, y1];
export const mapQuad = (m: Mapping, q: Quad): number[] => [0, 1, 2, 3].flatMap((i) => mapPoint(m, q[2 * i], q[2 * i + 1]));

/** Millimetres on the card → picture pixels. */
export const cardToPicture = (card: Quad): Mapping => mapping(rect(0, 0, CARD_W, CARD_H), card);

/** The part of the card between two points given in millimetres, as an area of the picture. */
export const cardArea = (card: Quad, x0: number, y0: number, x1: number, y1: number): number[] => mapQuad(cardToPicture(card), rect(x0, y0, x1, y1));

/** The 3:4 area around a card, with a margin of `m` card widths at the sides. */
export function around(card: Quad, m: number): number[] {
  const side = m * CARD_W;
  const w = CARD_W + 2 * side;
  const top = ((w * 4) / 3 - CARD_H) / 2;
  return cardArea(card, -side, -top, CARD_W + side, CARD_H + top);
}

/** The same outline with the bottom right corner as its top left one: a card held upside down. */
export const turned = (q: Quad): number[] => [...q.slice(4), ...q.slice(0, 4)];

/**
 * The area as w × h pixels, straightened: all red values, then green, then blue (0..255). When that makes it smaller,
 * the source pixels are averaged. Outside the picture its edge repeats.
 */
export function sampleArea(p: Picture, area: Quad, w: number, h: number): Float32Array {
  const m = mapping(rect(0, 0, w, h), area);
  const long = (a: number, b: number) => Math.hypot(area[2 * a] - area[2 * b], area[2 * a + 1] - area[2 * b + 1]);
  // samples per output pixel, each way: about one for every source pixel
  const n = Math.max(1, Math.min(6, Math.round(Math.max(long(0, 1), long(3, 2)) / w)));
  const out = new Float32Array(3 * w * h);
  const N = w * h;
  const { d, ch } = p;
  const maxX = p.w - 1;
  const maxY = p.h - 1;
  const share = 1 / (n * n);
  for (let y = 0, i = 0; y < h; y++) {
    for (let x = 0; x < w; x++, i++) {
      let r = 0;
      let g = 0;
      let b = 0;
      for (let s = 0; s < n; s++) {
        const v = y + (s + 0.5) / n;
        for (let t = 0; t < n; t++) {
          const u = x + (t + 0.5) / n;
          const k = 1 / (m[6] * u + m[7] * v + m[8]);
          const px = Math.min(maxX, Math.max(0, (m[0] * u + m[1] * v + m[2]) * k - 0.5));
          const py = Math.min(maxY, Math.max(0, (m[3] * u + m[4] * v + m[5]) * k - 0.5));
          const ix = px | 0;
          const iy = py | 0;
          const fx = px - ix;
          const fy = py - iy;
          const a = (iy * p.w + ix) * ch;
          const right = ix < maxX ? ch : 0;
          const c = a + (iy < maxY ? p.w * ch : 0);
          const wa = (1 - fx) * (1 - fy);
          const wb = fx * (1 - fy);
          const wc = (1 - fx) * fy;
          const wd = fx * fy;
          r += d[a] * wa + d[a + right] * wb + d[c] * wc + d[c + right] * wd;
          g += d[a + 1] * wa + d[a + right + 1] * wb + d[c + 1] * wc + d[c + right + 1] * wd;
          b += d[a + 2] * wa + d[a + right + 2] * wb + d[c + 2] * wc + d[c + right + 2] * wd;
        }
      }
      out[i] = r * share;
      out[N + i] = g * share;
      out[2 * N + i] = b * share;
    }
  }
  return out;
}

/** Half as wide and high: every 2 × 2 pixels averaged. */
export function halved(p: Picture): Picture {
  const w = p.w >> 1;
  const h = p.h >> 1;
  const d = new Uint8Array(w * h * 3);
  const row = p.w * p.ch;
  for (let y = 0, o = 0; y < h; y++)
    for (let x = 0; x < w; x++, o += 3) {
      const a = 2 * y * row + 2 * x * p.ch;
      for (let c = 0; c < 3; c++) d[o + c] = (p.d[a + c] + p.d[a + p.ch + c] + p.d[a + row + c] + p.d[a + row + p.ch + c] + 2) >> 2;
    }
  return { w, h, ch: 3, d };
}
