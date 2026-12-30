import { describe, expect, it } from 'vitest';
import { around, CARD_H, CARD_W, cardArea, cardToPicture, halved, mapPoint, mapping, type Picture, type Quad, sampleArea, turned } from './picture';

/** a picture drawn by a function of x and y */
const draw = (w: number, h: number, f: (x: number, y: number) => [number, number, number], ch: 3 | 4 = 4): Picture => {
  const d = new Uint8ClampedArray(w * h * ch).fill(255);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) d.set(f(x, y), (y * w + x) * ch);
  return { w, h, ch, d };
};
/** the corners of a card seen at an angle */
const TILTED: Quad = [40, 30, 210, 52, 196, 300, 28, 262];

describe('areas of a picture', () => {
  it('maps the four corners exactly, and the middle by perspective, not by averaging', () => {
    const m = mapping([0, 0, 1, 0, 1, 1, 0, 1], TILTED);
    [[0, 0], [1, 0], [1, 1], [0, 1]].forEach(([x, y], i) => {
      const p = mapPoint(m, x, y);
      expect(p[0]).toBeCloseTo(TILTED[2 * i], 6);
      expect(p[1]).toBeCloseTo(TILTED[2 * i + 1], 6);
    });
    // the middle of a rectangle seen at an angle is where its diagonals cross
    const [x, y] = mapPoint(m, 0.5, 0.5);
    const cross = (a: number, b: number) => (TILTED[2 * b] - TILTED[2 * a]) * (y - TILTED[2 * a + 1]) - (TILTED[2 * b + 1] - TILTED[2 * a + 1]) * (x - TILTED[2 * a]);
    expect(cross(0, 2)).toBeCloseTo(0, 6);
    expect(cross(1, 3)).toBeCloseTo(0, 6);
  });

  it('finds places on the card by their millimetres', () => {
    const m = cardToPicture(TILTED);
    expect(mapPoint(m, CARD_W, CARD_H).map(Math.round)).toEqual([196, 300]);
    const a = cardArea(TILTED, 0, 0, CARD_W, CARD_H);
    a.forEach((v, i) => expect(v).toBeCloseTo(TILTED[i], 6));
  });

  it('the area around a card has the network’s 3:4 shape with the card in its middle', () => {
    const straight: Quad = [100, 100, 163, 100, 163, 188, 100, 188]; // 1 pixel = 1 mm
    const a = around(straight, 0.1);
    expect(a.map((v) => Math.round(v * 10) / 10)).toEqual([93.7, 93.6, 169.3, 93.6, 169.3, 194.4, 93.7, 194.4]);
    expect((a[7] - a[1]) / (a[2] - a[0])).toBeCloseTo(4 / 3, 6);
  });

  it('turning by half a turn keeps the outline and swaps what is up', () => {
    expect(turned(TILTED)).toEqual([196, 300, 28, 262, 40, 30, 210, 52]);
  });
});

describe('cutting an area out of a picture', () => {
  it('straightens it: a colour ramp across the tilted card becomes a straight one', () => {
    const inv = mapping(TILTED, [0, 0, 1, 0, 1, 1, 0, 1]);
    const pic = draw(260, 330, (x, y) => {
      const [u, v] = mapPoint(inv, x + 0.5, y + 0.5);
      return [255 * u, 255 * v, 90];
    });
    const out = sampleArea(pic, TILTED, 20, 28);
    for (const [x, y] of [[2, 3], [10, 14], [17, 25]]) {
      expect(out[y * 20 + x]).toBeCloseTo((255 * (x + 0.5)) / 20, -0.4);
      expect(out[20 * 28 + y * 20 + x]).toBeCloseTo((255 * (y + 0.5)) / 28, -0.4);
      expect(out[2 * 20 * 28 + y * 20 + x]).toBeCloseTo(90, 1);
    }
  });

  it('averages when it makes things smaller: a fine checkerboard turns grey instead of flickering', () => {
    const pic = draw(240, 320, (x, y) => ((x + y) % 2 ? [255, 255, 255] : [0, 0, 0]), 3);
    const out = sampleArea(pic, [3, 5, 233, 4, 231, 312, 2, 315], 24, 32);
    expect(Math.min(...out)).toBeGreaterThan(100);
    expect(Math.max(...out)).toBeLessThan(155);
  });

  it('repeats the edge outside the picture', () => {
    const pic = draw(40, 40, () => [10, 20, 30]);
    expect([...new Set(sampleArea(pic, [-30, -30, 70, -30, 70, 70, -30, 70], 8, 8))].map(Math.round)).toEqual([10, 20, 30]);
  });

  it('halves a picture by averaging 2 × 2 pixels', () => {
    const h = halved(draw(4, 2, (x) => [x * 10, 0, 100]));
    expect([h.w, h.h, h.ch]).toEqual([2, 1, 3]);
    expect([...h.d]).toEqual([5, 0, 100, 25, 0, 100]);
  });
});
