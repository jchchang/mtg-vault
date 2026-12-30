import { describe, expect, it } from 'vitest';
import { type Layer, readNets, runLayers, type Tensor } from './nn';

const t = (c: number, h: number, w: number, d: number[]): Tensor => ({ c, h, w, d: Float32Array.from(d) });
/** a plain, slow convolution to check the fast ones against */
function slow(x: Tensor, l: Extract<Layer, { t: 'conv' }>): number[] {
  const H = Math.floor((x.h + 2 * l.p[0] - l.k[0]) / l.s[0]) + 1;
  const W = Math.floor((x.w + 2 * l.p[1] - l.k[1]) / l.s[1]) + 1;
  const out: number[] = [];
  for (let o = 0; o < l.o; o++)
    for (let r = 0; r < H; r++)
      for (let q = 0; q < W; q++) {
        let v = l.bias[o];
        const ins = l.dw ? [o] : Array.from({ length: l.i }, (_, i) => i);
        ins.forEach((i, n) => {
          for (let a = 0; a < l.k[0]; a++)
            for (let b = 0; b < l.k[1]; b++) {
              const y = r * l.s[0] + a - l.p[0];
              const z = q * l.s[1] + b - l.p[1];
              if (y < 0 || z < 0 || y >= x.h || z >= x.w) continue;
              v += l.w[(o * ins.length + n) * l.k[0] * l.k[1] + a * l.k[1] + b] * x.d[(i * x.h + y) * x.w + z];
            }
        });
        out.push(l.relu ? Math.max(0, v) : v);
      }
  return out;
}
let seed = 7;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
const conv = (i: number, o: number, k: [number, number], s: [number, number], p: [number, number], dw = false, relu = true): Layer => ({
  t: 'conv', i, o, k, s, p, dw, relu,
  w: Float32Array.from({ length: (dw ? o : i * o) * k[0] * k[1] }, rnd),
  bias: Float32Array.from({ length: o }, rnd),
});
const near = (a: ArrayLike<number>, b: number[]) => {
  expect(a.length).toBe(b.length);
  for (let i = 0; i < b.length; i++) expect(a[i]).toBeCloseTo(b[i], 4);
};

describe('small networks', () => {
  it('a 1×1 convolution mixes channels: one output is 2a − b + 1', () => {
    const l: Layer = { t: 'conv', i: 2, o: 1, k: [1, 1], s: [1, 1], p: [0, 0], dw: false, relu: false, w: Float32Array.of(2, -1), bias: Float32Array.of(1) };
    expect([...runLayers([l], t(2, 1, 2, [3, 4, 5, 1])).d]).toEqual([2, 8]);
  });

  it('every kind of convolution used gives the same result as the plain definition', () => {
    const x = t(6, 9, 11, Array.from({ length: 6 * 9 * 11 }, rnd));
    for (const l of [
      conv(6, 5, [3, 3], [2, 2], [1, 1]),
      conv(6, 11, [1, 1], [1, 1], [0, 0]),
      conv(6, 6, [3, 3], [1, 1], [1, 1], true),
      conv(6, 6, [5, 5], [1, 1], [2, 2], true),
      conv(6, 6, [3, 3], [2, 1], [1, 1], true),
      conv(6, 6, [7, 1], [1, 1], [0, 0], true, false),
      conv(6, 6, [1, 7], [1, 1], [0, 3], true),
    ])
      near(runLayers([l], x).d, slow(x, l as never));
  });

  it('push / add is a shortcut around the layers between them', () => {
    const l: Layer = { t: 'conv', i: 1, o: 1, k: [1, 1], s: [1, 1], p: [0, 0], dw: false, relu: false, w: Float32Array.of(3), bias: Float32Array.of(0) };
    expect([...runLayers([{ t: 'push' }, l, { t: 'add' }], t(1, 1, 3, [1, 2, 3])).d]).toEqual([4, 8, 12]);
  });

  it('unpacks 8-bit weights: each output channel has its own scale and bias', () => {
    const head = JSON.stringify({ demo: [{ t: 'conv', i: 2, o: 2, k: [1, 1], s: [1, 1], p: [0, 0], dw: 0, relu: 0, n: 4, at: 0 }, { t: 'push' }] });
    const h = new TextEncoder().encode(head.padEnd(Math.ceil(head.length / 4) * 4));
    const file = new Uint8Array(8 + h.length + 20);
    new Uint32Array(file.buffer, 0, 2).set([0x314e564d, h.length]);
    file.set(h, 8);
    new Float32Array(file.buffer, 8 + h.length, 4).set([0.5, 0.25, 1, -1]); // scales, then biases
    new Int8Array(file.buffer, 8 + h.length + 16, 4).set([2, -4, 127, -127]);
    const { demo } = readNets(file.buffer);
    expect(demo).toHaveLength(2);
    const c = demo[0] as Extract<Layer, { t: 'conv' }>;
    expect([...c.w]).toEqual([1, -2, 31.75, -31.75]);
    expect([...c.bias]).toEqual([1, -1]);
    expect(() => readNets(new TextEncoder().encode('<!doctype html>').buffer as ArrayBuffer)).toThrow(/damaged/);
  });
});
