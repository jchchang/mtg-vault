/**
 * Runs the scanner's small neural networks (find the card's corners, read the set line, recognise the set symbol) on
 * plain typed arrays, so no machine-learning library has to be downloaded. The networks are trained by the scripts in
 * scripts/scan-train/ and shipped as one file (nets.bin, 8-bit weights).
 *
 * nets.bin, little-endian: magic, length of the JSON header (2 × uint32) · header {name: layers} · for each convolution,
 * at its `at` offset after the header: scale per output channel, bias per output channel (float32), weights (int8).
 * (No runtime imports: the daily data build loads this file directly in Node.)
 */

/** channels × height × width */
export interface Tensor {
  c: number;
  h: number;
  w: number;
  d: Float32Array;
}

export type Layer =
  | {
      t: 'conv';
      /** channels in / out */
      i: number;
      o: number;
      /** kernel, stride and padding: [vertical, horizontal] */
      k: [number, number];
      s: [number, number];
      p: [number, number];
      /** every channel on its own (depthwise) */
      dw: boolean;
      /** negative results become 0 */
      relu: boolean;
      w: Float32Array;
      bias: Float32Array;
    }
  /** remember the picture here … and add it to the result there */
  | { t: 'push' }
  | { t: 'add' };
type Conv = Extract<Layer, { t: 'conv' }>;

export const NETS_MAGIC = 0x314e564d; // "MVN1"

export function readNets(file: ArrayBuffer): Record<string, Layer[]> {
  const [magic, len] = file.byteLength >= 8 ? new Uint32Array(file, 0, 2) : [0, 0];
  if (magic !== NETS_MAGIC || 8 + len > file.byteLength) throw new Error('nets.bin is damaged');
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(file, 8, len))) as Record<string, (Omit<Conv, 'w' | 'bias' | 'dw' | 'relu'> & { dw: number; relu: number; n: number; at: number })[]>;
  const out: Record<string, Layer[]> = {};
  for (const [name, layers] of Object.entries(head)) {
    out[name] = layers.map((l): Layer => {
      if ((l.t as string) !== 'conv') return { t: l.t as unknown as 'push' | 'add' };
      const at = 8 + len + l.at;
      const scale = new Float32Array(file.slice(at, at + 4 * l.o));
      const bias = new Float32Array(file.slice(at + 4 * l.o, at + 8 * l.o));
      const q = new Int8Array(file, at + 8 * l.o, l.n);
      const per = l.n / l.o;
      return { t: 'conv', i: l.i, o: l.o, k: l.k, s: l.s, p: l.p, dw: !!l.dw, relu: !!l.relu, bias, w: Float32Array.from(q, (v, i) => v * scale[Math.floor(i / per)]) };
    });
  }
  return out;
}

export function runLayers(layers: readonly Layer[], x: Tensor): Tensor {
  const kept: Tensor[] = [];
  for (const l of layers) {
    if (l.t === 'conv') x = convolve(x, l);
    else if (l.t === 'push') kept.push(x);
    else x = plus(x, kept.pop()!);
  }
  return x;
}

export function plus(a: Tensor, b: Tensor): Tensor {
  const d = new Float32Array(a.d.length);
  for (let i = 0; i < d.length; i++) d[i] = a.d[i] + b.d[i];
  return { ...a, d };
}

/** Twice as wide and high, every value repeated. */
export function doubled(x: Tensor): Tensor {
  const w = x.w * 2;
  const d = new Float32Array(x.d.length * 4);
  for (let c = 0, i = 0; c < x.c; c++)
    for (let y = 0; y < x.h; y++) {
      const o = (c * x.h * 2 + y * 2) * w;
      for (let q = 0; q < x.w; q++, i++) d[o + 2 * q] = d[o + 2 * q + 1] = x.d[i];
      d.copyWithin(o + w, o, o + w);
    }
  return { c: x.c, h: x.h * 2, w, d };
}

/** The average of every channel. */
export function averages(x: Tensor): Tensor {
  const n = x.h * x.w;
  const d = new Float32Array(x.c);
  for (let c = 0; c < x.c; c++) {
    let s = 0;
    for (let i = c * n; i < (c + 1) * n; i++) s += x.d[i];
    d[c] = s / n;
  }
  return { c: x.c, h: 1, w: 1, d };
}

function convolve(x: Tensor, l: Conv): Tensor {
  const h = Math.floor((x.h + 2 * l.p[0] - l.k[0]) / l.s[0]) + 1;
  const w = Math.floor((x.w + 2 * l.p[1] - l.k[1]) / l.s[1]) + 1;
  const n = h * w;
  const out = new Float32Array(l.o * n);
  for (let o = 0; o < l.o; o++) out.fill(l.bias[o], o * n, (o + 1) * n);
  if (l.k[0] === 1 && l.k[1] === 1) mix(x.d, l, n, out);
  else slide(x, l, h, w, out);
  if (l.relu) for (let i = 0; i < out.length; i++) if (out[i] < 0) out[i] = 0;
  return { c: l.o, h, w, d: out };
}

/** 1×1 convolution, where nearly all the time goes: each output is a sum of scaled input channels, added eight at a time. */
function mix(d: Float32Array, l: Conv, n: number, out: Float32Array) {
  const { w, i: ins } = l;
  for (let o = 0; o < l.o; o++) {
    const y = o * n;
    const q = o * ins;
    let i = 0;
    for (; i + 7 < ins; i += 8) {
      const a0 = w[q + i];
      const a1 = w[q + i + 1];
      const a2 = w[q + i + 2];
      const a3 = w[q + i + 3];
      const a4 = w[q + i + 4];
      const a5 = w[q + i + 5];
      const a6 = w[q + i + 6];
      const a7 = w[q + i + 7];
      let p = i * n;
      for (let j = y; j < y + n; j++, p++)
        out[j] += a0 * d[p] + a1 * d[p + n] + a2 * d[p + 2 * n] + a3 * d[p + 3 * n] + a4 * d[p + 4 * n] + a5 * d[p + 5 * n] + a6 * d[p + 6 * n] + a7 * d[p + 7 * n];
    }
    for (; i < ins; i++) {
      const a = w[q + i];
      for (let j = y, p = i * n; j < y + n; j++, p++) out[j] += a * d[p];
    }
  }
}

/** Any other convolution: the input gets a margin of zeros, then every row of the kernel is added row by row. */
function slide(x: Tensor, l: Conv, h: number, w: number, out: Float32Array) {
  const [kh, kw] = l.k;
  const [sh, sw] = l.s;
  const [ph, pw] = l.p;
  const H = x.h + 2 * ph;
  const W = x.w + 2 * pw;
  const d = new Float32Array(x.c * H * W);
  for (let c = 0; c < x.c; c++)
    for (let y = 0; y < x.h; y++) d.set(x.d.subarray((c * x.h + y) * x.w, (c * x.h + y + 1) * x.w), (c * H + y + ph) * W + pw);
  const ins = l.dw ? 1 : l.i;
  const k = l.w;
  for (let o = 0; o < l.o; o++)
    for (let i = 0; i < ins; i++) {
      const base = (l.dw ? o : i) * H * W;
      for (let a = 0; a < kh; a++) {
        const q = ((o * ins + i) * kh + a) * kw;
        for (let r = 0; r < h; r++) {
          let p = base + (r * sh + a) * W;
          const y = (o * h + r) * w;
          if (kw === 3) {
            const k0 = k[q];
            const k1 = k[q + 1];
            const k2 = k[q + 2];
            for (let j = y; j < y + w; j++, p += sw) out[j] += k0 * d[p] + k1 * d[p + 1] + k2 * d[p + 2];
          } else if (kw === 5) {
            const k0 = k[q];
            const k1 = k[q + 1];
            const k2 = k[q + 2];
            const k3 = k[q + 3];
            const k4 = k[q + 4];
            for (let j = y; j < y + w; j++, p += sw) out[j] += k0 * d[p] + k1 * d[p + 1] + k2 * d[p + 2] + k3 * d[p + 3] + k4 * d[p + 4];
          } else
            for (let j = y; j < y + w; j++, p += sw) {
              let v = 0;
              for (let b = 0; b < kw; b++) v += k[q + b] * d[p + b];
              out[j] += v;
            }
        }
      }
    }
}
