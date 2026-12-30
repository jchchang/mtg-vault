/**
 * Recognises a card by its picture. The straightened card is shrunk to 40 × 56 pixels and turned into a fingerprint of
 * 96 numbers that stays nearly the same in poor light, with glare, in a sleeve or a little off its outline. The table
 * of all cards' fingerprints (see table.ts) is then searched for the most similar one.
 *
 * How: brightness and two colour channels, each on its own scale → their slow and medium waves (a cosine transform) →
 * one matrix, learned from distorted card pictures, that keeps what tells cards apart (scripts/scan-train/).
 */
import { type Layer, runLayers } from './nn.ts';
import { type Picture, type Quad, sampleArea } from './picture.ts';

const W = 40;
const H = 56;
/** numbers in a fingerprint, and bytes it takes in the table (4 bits each) */
export const FP_SIZE = 96;
export const FP_BYTES = FP_SIZE / 2;

export interface PrintNet {
  matrix: Layer[];
  /** how much each number counts in a comparison */
  weight: Float32Array;
}

export function printNet(nets: Record<string, Layer[]>): PrintNet {
  const w = nets['print.weight']?.[0];
  if (!nets.print || w?.t !== 'conv') throw new Error('no fingerprint network');
  return { matrix: nets.print, weight: w.bias };
}

/** The waves used, [down, across]: all slower than a limit, without the plain average. */
const waves = (n: number): [number, number][] => {
  const out: [number, number][] = [];
  for (let i = 0; i < 2 * n; i++) for (let j = 0; j < n; j++) if (i / 1.4 + j <= n && (i || j)) out.push([i, j]);
  return out;
};
const LIGHT = waves(20);
const COLOUR = waves(11);
const cosines = (n: number, k: number): Float32Array => {
  const out = new Float32Array(k * n);
  for (let i = 0; i < k; i++) for (let x = 0; x < n; x++) out[i * n + x] = Math.sqrt((i ? 2 : 1) / n) * Math.cos((Math.PI * i * (2 * x + 1)) / (2 * n));
  return out;
};
const ACROSS = cosines(W, 20);
const DOWN = cosines(H, 40);

/** The fingerprint of the card at `card` in the picture, in steps of the table's 4-bit numbers. */
export function fingerprint(net: PrintNet, pic: Picture, card: Quad): Float32Array {
  const rgb = sampleArea(pic, card, W, H);
  const n = W * H;
  const plane = new Float32Array(n);
  const rows = new Float32Array(H * 20);
  const f = new Float32Array(LIGHT.length + 2 * COLOUR.length);
  let at = 0;
  for (let c = 0; c < 3; c++) {
    let sum = 0;
    let sq = 0;
    for (let i = 0; i < n; i++) {
      const y = (0.299 * rgb[i] + 0.587 * rgb[n + i] + 0.114 * rgb[2 * n + i]) / 255;
      const v = c === 0 ? y : c === 1 ? rgb[2 * n + i] / 255 - y : rgb[i] / 255 - y;
      plane[i] = v;
      sum += v;
      sq += v * v;
    }
    const mean = sum / n;
    const scale = 1 / (Math.sqrt(Math.max(0, sq / n - mean * mean)) + 1e-3) / 40;
    const use = c ? COLOUR : LIGHT;
    const k = c ? 11 : 20;
    for (let y = 0; y < H; y++)
      for (let j = 0; j < k; j++) {
        let v = 0;
        for (let x = 0, o = y * W, q = j * W; x < W; x++) v += plane[o + x] * ACROSS[q + x];
        rows[y * 20 + j] = v;
      }
    for (const [i, j] of use) {
      let v = 0;
      for (let y = 0, q = i * H; y < H; y++) v += rows[y * 20 + j] * DOWN[q + y];
      f[at++] = v * scale;
    }
  }
  return runLayers(net.matrix, { c: f.length, h: 1, w: 1, d: f }).d;
}

/** A fingerprint as the table stores it: two numbers a byte, −7..7 kept as 1..15. */
export function packFingerprint(f: Float32Array): Uint8Array {
  const q = (v: number) => Math.max(-7, Math.min(7, Math.round(v))) + 8;
  return Uint8Array.from({ length: FP_BYTES }, (_, i) => (q(f[2 * i]) << 4) | q(f[2 * i + 1]));
}

export interface Match {
  /** number of the look in the table */
  look: number;
  /** −1..1: above about 0.7 is the same picture, other cards are mostly below 0.6 */
  sim: number;
}

/** numbers compared for every card before only the promising ones are compared in full */
const FIRST = 24;
const KEEP = 600;

export class LookTable {
  readonly size: number;
  private net: PrintNet;
  private d: Int8Array;
  /** 1 / length of each fingerprint */
  private inv: Float32Array;
  private rough: Float32Array;

  // (no `private net` in the parameters: the data build runs this file in Node, which only strips the types)
  constructor(net: PrintNet, packed: Uint8Array) {
    this.net = net;
    this.size = Math.floor(packed.length / FP_BYTES);
    this.d = new Int8Array(this.size * FP_SIZE);
    this.inv = new Float32Array(this.size);
    this.rough = new Float32Array(this.size);
    const w = net.weight;
    for (let i = 0, o = 0, p = 0; i < this.size; i++) {
      let s = 0;
      for (let k = 0; k < FP_SIZE; k += 2, p++) {
        const a = (packed[p] >> 4) - 8;
        const b = (packed[p] & 15) - 8;
        this.d[o++] = a;
        this.d[o++] = b;
        s += a * a * w[k] + b * b * w[k + 1];
      }
      this.inv[i] = 1 / Math.sqrt(s || 1);
    }
  }

  /** the fingerprint ready for comparing: weighed, and of length 1 */
  private ready(f: Float32Array): Float32Array {
    const w = this.net.weight;
    let s = 0;
    for (let k = 0; k < FP_SIZE; k++) s += f[k] * f[k] * w[k];
    const inv = 1 / Math.sqrt(s || 1);
    return Float32Array.from(f, (v, k) => v * w[k] * inv);
  }

  private compare(q: Float32Array, i: number): number {
    let s = 0;
    for (let k = 0, o = i * FP_SIZE; k < FP_SIZE; k++, o++) s += q[k] * this.d[o];
    return s * this.inv[i];
  }

  similarity(f: Float32Array, look: number): number {
    return this.compare(this.ready(f), look);
  }

  /** The `n` most similar cards, best first. The numbers are sorted by how much they tell, so a few rule out most cards. */
  search(f: Float32Array, n: number): Match[] {
    const q = this.ready(f);
    const { d, inv, rough, size } = this;
    const count = new Uint32Array(512);
    for (let i = 0, o = 0; i < size; i++, o += FP_SIZE) {
      let s = 0;
      for (let k = 0; k < FIRST; k += 4) s += q[k] * d[o + k] + q[k + 1] * d[o + k + 1] + q[k + 2] * d[o + k + 2] + q[k + 3] * d[o + k + 3];
      s *= inv[i];
      rough[i] = s;
      count[Math.max(0, Math.min(511, Math.floor((s + 1) * 256)))]++;
    }
    let cut = 511;
    for (let c = 0; cut > 0 && (c += count[cut]) < KEEP; cut--);
    const least = cut / 256 - 1;
    const best: Match[] = [];
    for (let i = 0; i < size; i++) {
      if (rough[i] < least) continue;
      const sim = this.compare(q, i);
      if (best.length >= n && sim <= best[best.length - 1].sim) continue;
      let at = best.length;
      while (at > 0 && best[at - 1].sim < sim) at--;
      best.splice(at, 0, { look: i, sim });
      if (best.length > n) best.pop();
    }
    return best;
  }
}
