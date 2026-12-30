import { describe, expect, it } from 'vitest';
import { FP_BYTES, FP_SIZE, type PrintNet } from './fingerprint';
import { SIGNS, STEPS } from './setline';
import { CardTable, encodeTable, type Printing, type TableInput } from './table';
import { finishSeen, printedCode, printedNumber, rankVersions, type Seen } from './version';

const line = (text: string, weak = 1): Float32Array => {
  const n = SIGNS.length + 1;
  const p = new Float32Array(STEPS * n).fill(0.0002);
  for (let t = 0; t < STEPS; t++) p[t * n] = 0.99;
  [...text].forEach((c, i) => {
    for (const t of [3 + 4 * i, 4 + 4 * i]) {
      p[t * n] = 1 - 0.98 * weak;
      p[t * n + SIGNS.indexOf(c) + 1] = 0.98 * weak;
    }
  });
  return p.map(Math.log);
};
const net: PrintNet = { matrix: [], weight: new Float32Array(FP_SIZE).fill(1) };
const card = (set: string, cn: string, o: Partial<Printing> = {}): Printing => ({ set, cn, rarity: 'rare', finishes: ['nonfoil', 'foil'], line: true, ...o });
const sym = (k: number) => Int8Array.from({ length: 48 }, (_, i) => (i === k ? 127 : 0));
const code = (k: number) => Float32Array.from({ length: 48 }, (_, i) => (i === k ? 1 : 0));
const table = (looks: Printing[][], symbols: TableInput['symbols'] = []) =>
  new CardTable(net, encodeTable({
    built: '', symbols, looks: looks.map((cards, i) => ({ name: 'Card', print: new Uint8Array(FP_BYTES).fill(16 * (i + 2) + 8), cards })),
    sets: Object.fromEntries(looks.flat().map((c) => [c.set, { icon: c.set }])),
  }).buffer as ArrayBuffer);
const best = (t: CardTable, seen: Partial<Seen>) => {
  const r = rankVersions(t, t.looksOf('Card'), { sims: new Map(t.looksOf('Card').map((l) => [l, 0.9])), line: null, symbol: null, stamp: null, ...seen });
  return { ...r[0], id: `${r[0].printing.set}#${r[0].printing.cn}` };
};

describe('which version of the card it is', () => {
  it('knows what is printed: promo and token sets carry the plain set code, The List the original one', () => {
    const known = (s: string) => ['blb', 'bro', 'ltr', 'plst', 'pblb', 'tltr', 'c21', 'sld'].includes(s);
    expect(printedCode(card('blb', '1'), known)).toBe('BLB');
    expect(printedCode(card('pblb', '1p'), known)).toBe('BLB');
    expect(printedCode(card('tltr', '1'), known)).toBe('LTR');
    expect(printedCode(card('plst', 'C21-263'), known)).toBe('C21');
    expect(printedNumber(card('plst', 'C21-263'))).toEqual({ digits: '263', mark: true });
    expect(printedNumber(card('pbro', '81s'))).toEqual({ digits: '81', mark: false });
  });

  it('the number tells two versions of one set apart (The One Ring: normal or surge foil)', () => {
    const t = table([[card('ltr', '690'), card('ltr', '791', { finishes: ['foil'] })]]);
    const r = best(t, { line: { top: line('M0791'), bottom: line('LTR*EN') } });
    expect(r.id).toBe('ltr#791');
    expect(r.share).toBeGreaterThan(0.95);
    expect(best(t, { line: { top: line('M0690'), bottom: line('LTR.EN') } }).id).toBe('ltr#690');
  });

  it('reads the older order too: number first, then rarity', () => {
    const t = table([[card('c14', '81'), card('c15', '81'), card('c14', '87')]]);
    expect(best(t, { line: { top: line('087R'), bottom: line('C14.EN') } }).id).toBe('c14#87');
  });

  it('a sharp reading beats a slightly more similar picture, an unreadable one doesn’t', () => {
    const t = table([[card('blb', '10')], [card('blb', '310')]]);
    const [a, b] = t.looksOf('Card');
    const sims = new Map([[a, 0.93], [b, 0.9]]);
    expect(best(t, { sims, line: { top: line('R0310'), bottom: line('BLB.EN') } }).id).toBe('blb#310');
    expect(best(t, { sims, line: { top: line(''), bottom: line('') } }).id).toBe('blb#10');
  });

  it('the set symbol decides between old cards with the same picture', () => {
    const old = { line: false };
    const t = table([[card('m10', '146', old), card('m11', '149', old), card('8ed', '200', old)]], [['m10', 1], ['m11', 2], ['8ed', 3]].map(([icon, k]) => ({ icon: icon as string, rarity: 'rare' as const, code: sym(k as number) })));
    const r = best(t, { symbol: code(2) });
    expect(r.id).toBe('m11#149');
    expect(r.share).toBeGreaterThan(0.8);
    expect(best(t, { symbol: null }).share).toBeLessThan(0.5); // nothing to tell them apart
    // a set whose symbol isn't known is no worse than one whose symbol doesn't fit
    const u = table([[card('m10', '146', old), card('new', '1', old)]], [{ icon: 'm10', rarity: 'rare', code: sym(1) }]);
    expect(best(u, { symbol: code(1) }).id).toBe('m10#146');
    expect(best(u, { symbol: code(2) }).id).toBe('new#1');
  });

  it('tells stamped promos from the ordinary card by the stamp; without a readable one it is the ordinary card', () => {
    const t = table([[card('peld', '81s', { stamp: 'date', finishes: ['foil'] }), card('peld', '81p', { stamp: 'mark' }), card('eld', '81')]]);
    const text = { top: line('081M'), bottom: line('ELD*EN') };
    const stamp = (none: number, mark: number, date: number) => Float32Array.of(none, mark, date).map(Math.log);
    expect(best(t, { line: text }).id).toBe('eld#81');
    expect(best(t, { line: text, stamp: stamp(0.98, 0.01, 0.01) }).id).toBe('eld#81');
    expect(best(t, { line: text, stamp: stamp(0.01, 0.98, 0.01) }).id).toBe('peld#81p');
    expect(best(t, { line: text, stamp: stamp(0.01, 0.01, 0.98) }).id).toBe('peld#81s');
    const newer = table([[card('pbro', '81s', { stamp: 'date?', finishes: ['foil'] }), card('bro', '81')]]);
    const plain = best(newer, { stamp: stamp(0.98, 0.01, 0.01) });
    expect(plain.id).toBe('bro#81');
    expect(plain.share).toBeGreaterThan(0.9); // one picture is enough: ordinary cards are far more common
    expect(best(newer, { line: { top: line('081M'), bottom: line('BRO.EN') } }).share).toBeGreaterThan(0.9);
    // … but not so much more common among foils, and prerelease cards are all foil: then it asks
    const foil = best(newer, { line: { top: line('081M'), bottom: line('BRO*EN') } });
    expect(foil.id).toBe('bro#81');
    expect(foil.share).toBeLessThan(0.85);
    expect(best(newer, { stamp: stamp(0.01, 0.01, 0.98) }).id).toBe('pbro#81s');
  });

  it('knows a card of The List by the mark at the bottom left, also on old cards without a set line', () => {
    const old = { line: false };
    const t = table([[card('plst', 'DDG-66', old), card('ddg', '66', old)]]);
    expect(best(t, { line: { top: line('@'), bottom: line('') } }).id).toBe('plst#DDG-66');
    expect(best(t, { line: { top: line(''), bottom: line('') } }).id).toBe('ddg#66');
    const newer = table([[card('plst', 'C21-263'), card('c21', '263')]]);
    expect(best(newer, { line: { top: line('@263U'), bottom: line('C21.EN') } }).id).toBe('plst#C21-263');
    expect(best(newer, { line: { top: line('263U'), bottom: line('C21.EN') } }).id).toBe('c21#263');
  });

  it('expects the original set’s symbol on a card of The List', () => {
    const old = { line: false };
    const t = table([[card('plst', 'DDG-66', old), card('plst', 'M10-150', old), card('m10', '1', old), card('ddg', '2', old)]], [['m10', 1], ['ddg', 2], ['plst', 3]].map(([icon, k]) => ({ icon: icon as string, rarity: 'rare' as const, code: sym(k as number) })));
    expect(best(t, { symbol: code(2), line: { top: line('@'), bottom: line('') } }).id).toBe('plst#DDG-66');
  });

  it('takes a scarce printing only when something speaks for it', () => {
    const old = { line: false };
    const t = table([[card('sum', '1', { ...old, scarce: true }), card('3ed', '1', old)]]);
    expect(best(t, {}).id).toBe('3ed#1');
  });

  it('tells foil from normal by the star, when it is seen clearly', () => {
    expect(finishSeen({ top: line('M0791'), bottom: line('LTR*EN') }, 'LTR')).toBe('foil');
    expect(finishSeen({ top: line('M0791'), bottom: line('LTR.DE') }, 'LTR')).toBe('nonfoil');
    expect(finishSeen({ top: line(''), bottom: line('') }, 'LTR')).toBeNull();
    expect(finishSeen(null, 'LTR')).toBeNull();
  });
});
