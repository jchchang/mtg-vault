import { describe, expect, it } from 'vitest';
import { LETTER, misfit, printedText, readSigns, SIGNS, signsOf, STEPS } from './setline';

/** what the network would answer for a text: every sign for two steps, two empty steps between; `doubt` moves probability to another sign */
function seen(text: string, doubt: Record<number, [string, number]> = {}): Float32Array {
  const n = SIGNS.length + 1;
  const p = new Float32Array(STEPS * n).fill(0.0002);
  for (let t = 0; t < STEPS; t++) p[t * n] = 0.99;
  [...text].forEach((c, i) => {
    for (const t of [3 + 4 * i, 4 + 4 * i]) {
      p[t * n] = 0.01;
      const [other, share] = doubt[i] ?? ['', 0];
      p[t * n + SIGNS.indexOf(c) + 1] = 0.98 * (1 - share);
      if (other) p[t * n + SIGNS.indexOf(other) + 1] = 0.98 * share;
    }
  });
  return p.map(Math.log);
}

describe('reading the set line', () => {
  it('spells out what the network saw', () => {
    expect(readSigns(seen('U0146'))).toBe('U0146');
    expect(readSigns(seen('M11.EN'))).toBe('M11.EN'); // a doubled sign is not lost
    expect(readSigns(seen(''))).toBe('');
  });

  it('a text that was seen has no misfit; one wrong sign costs much, a doubtful sign little', () => {
    const lp = seen('BLB.EN', { 0: ['8', 0.3] });
    expect(misfit(lp, signsOf('BLB.EN'))).toBeCloseTo(0, 3);
    const doubtful = misfit(lp, signsOf('8LB.EN'));
    expect(doubtful).toBeGreaterThan(0.5);
    expect(doubtful).toBeLessThan(3);
    expect(misfit(lp, signsOf('FDN.EN'))).toBeGreaterThan(12);
  });

  it('can check only the start: the set code, whatever language follows', () => {
    const lp = seen('OTJ*DE');
    expect(misfit(lp, signsOf('OTJ'), true)).toBeCloseTo(0, 3);
    expect(misfit(lp, signsOf('OTP'), true)).toBeGreaterThan(5);
    expect(misfit(lp, signsOf('OTJ'))).toBeGreaterThan(8); // the rest is unexplained
  });

  it('allows any letter or sign in a place', () => {
    const lp = seen('P0126');
    expect(misfit(lp, [LETTER, ...signsOf('0126')])).toBeCloseTo(0, 3);
    expect(misfit(lp, [LETTER, ...signsOf('0127')])).toBeGreaterThan(4);
    expect(misfit(seen('7'), [[...signsOf('0123456789').flat(), ...LETTER]])).toBeCloseTo(0, 3);
    expect(misfit(seen('7'), [LETTER])).toBeGreaterThan(4);
  });

  it('gives set code and number for a card nobody told it about', () => {
    expect(printedText({ top: seen('U0146'), bottom: seen('BLB.EN') })).toEqual({ set: 'blb', cn: '146' });
    expect(printedText({ top: seen('081R'), bottom: seen('C14*DE') })).toEqual({ set: 'c14', cn: '81' });
    expect(printedText({ top: seen('@263U'), bottom: seen('C21.EN') })).toEqual({ set: 'c21', cn: '263' });
    expect(printedText({ top: seen('R'), bottom: seen('BLB.EN') })).toBeNull();
    expect(printedText({ top: seen('U0146'), bottom: seen('EN') })).toBeNull();
    expect(printedText({ top: seen(''), bottom: seen('') })).toBeNull();
  });

  it('a text longer than the line cannot fit', () => {
    expect(misfit(seen('A'), signsOf('A'.repeat(40)))).toBe(Infinity);
  });
});
