/**
 * Finds the card in a camera picture: a small network looks at the whole view and says where the card's four corners
 * are, also when a finger, a sleeve or a dark table hides its border. A second one looks at the straightened card and
 * corrects them.
 */
import { averages, doubled, type Layer, plus, runLayers } from './nn.ts';
import { around, mapping, mapPoint, type Picture, type Quad, sampleArea } from './picture.ts';

const W = 96;
const H = 128;
/** the network's answer is a grid of votes */
const GW = 12;
const GH = 16;
/** margin around the card for the second look, in card widths */
export const MARGIN = 0.11;

export interface CornerNet {
  low: Layer[];
  deep: Layer[];
  up: Layer[];
  out: Layer[];
  has: Layer[];
}

export function cornerNet(nets: Record<string, Layer[]>, name: string): CornerNet {
  const part = (p: string) => {
    const l = nets[`${name}.${p}`];
    if (!l) throw new Error(`no network ${name}.${p}`);
    return l;
  };
  return { low: part('low'), deep: part('deep'), up: part('up'), out: part('out'), has: part('has') };
}

export interface Look {
  /** the card's corners in the picture */
  card: number[];
  /** 0..1: how sure it is that there is a card */
  sure: number;
}

/** Looks for a card in a 3:4 area of the picture. */
export function lookForCard(net: CornerNet, pic: Picture, area: Quad): Look {
  const d = sampleArea(pic, area, W, H);
  for (let i = 0; i < d.length; i++) d[i] = (d[i] - 118) / 64;
  const low = runLayers(net.low, { c: 3, h: H, w: W, d });
  const deep = runLayers(net.deep, low);
  const y = runLayers(net.out, plus(low, doubled(runLayers(net.up, deep)))).d;
  // every cell of the grid votes for all four corners; per corner, the votes are weighed by how good that cell's view is
  const n = GW * GH;
  const m = mapping([0, 0, 1, 0, 1, 1, 0, 1], area);
  const card: number[] = [];
  for (let k = 0; k < 4; k++) {
    let top = -Infinity;
    for (let i = 0; i < n; i++) top = Math.max(top, y[(8 + k) * n + i]);
    let s = 0;
    let u = 0;
    let v = 0;
    for (let i = 0; i < n; i++) {
      const w = Math.exp(y[(8 + k) * n + i] - top);
      s += w;
      u += w * (y[2 * k * n + i] * 0.5 + ((i % GW) + 0.5) / GW);
      v += w * (y[(2 * k + 1) * n + i] * 0.5 + (Math.floor(i / GW) + 0.5) / GH);
    }
    card.push(...mapPoint(m, u / s, v / s));
  }
  return { card, sure: 1 / (1 + Math.exp(-runLayers(net.has, averages(deep)).d[0])) };
}

/** The 3:4 area in the middle of a picture: a phone's is about that shape or taller, a computer's is wider. */
export function middleArea(p: { w: number; h: number }): Quad {
  const w = Math.min(p.w, (p.h * 3) / 4 < p.w * 0.8 ? (p.h * 3) / 4 : p.w);
  const h = (w * 4) / 3;
  const x = (p.w - w) / 2;
  const y = (p.h - h) / 2;
  return [x, y, x + w, y, x + w, y + h, x, y + h];
}

/** The card in the middle area of the picture, corrected by `looks` closer looks. */
export function findCard(find: CornerNet, fine: CornerNet, pic: Picture, area: Quad = middleArea(pic), looks = 1): Look {
  let f = lookForCard(find, pic, area);
  for (let i = 0; i < looks && f.sure > 0.3; i++) f = { ...lookForCard(fine, pic, around(f.card, MARGIN)), sure: f.sure };
  return f;
}
