import { describe, expect, it } from 'vitest';
import { buildNameIndex } from './fuzzy';
import {
  band,
  bestTitle,
  boxBlur3,
  CAMERA_HOLD_MS,
  type CameraInputs,
  cameraRuns,
  cameraWanted,
  clampRect,
  codeDistance,
  findCollectorNumber,
  guardStep,
  guideRect,
  looksInverted,
  matchTitle,
  NEW_GUARD,
  nextCameraHold,
  parseCollectorInfo,
  pickPrinting,
  prepPixels,
  readInfoText,
  resolveSetCode,
  type ScanGuard,
  TITLE_BAND,
  titleCandidates,
  viewToSource,
} from './scan';

const index = buildNameIndex([
  'Sol Ring',
  'Sol Talisman',
  'Solemn Simulacrum',
  'Ring of Kalonia',
  'Kraul Whipcracker',
  'Kraul Harpooner',
  'Lightning Bolt',
  'Llanowar Elves',
  'Delver of Secrets // Insectile Aberration',
  'Bonecrusher Giant // Stomp',
  'Fog',
  'Fog Bank',
  'Liliana of the Veil',
  "Thassa's Oracle",
  'Jace, the Mind Sculptor',
  'Counterspell',
  'Island',
  'Forest',
  'Goblin Roughrider',
  'Banishing Light',
  'Kaito Shizuki',
  "Norn's Wellspring",
  'Wellspring',
  'Knight of New Benalia',
  'New Benalia',
  'Planar Cleansing',
  'Cleansing',
  'Wizards of the _____',
  'Vigilance',
]);

describe('matchTitle: the card name in an OCR line', () => {
  it('reads an exact name', () => {
    expect(matchTitle(index, 'Sol Ring')).toEqual({ name: 'Sol Ring', score: 1, text: 'sol ring' });
  });

  it('ignores the mana cost and bits of the frame around the name', () => {
    expect(matchTitle(index, 'Liliana of the Veil 1BB')?.name).toBe('Liliana of the Veil');
    expect(matchTitle(index, '|   Kraul Whipcracker                   Rud')?.name).toBe('Kraul Whipcracker');
    expect(matchTitle(index, 'Sol Ring ①')?.name).toBe('Sol Ring');
    expect(matchTitle(index, "Thassa's Oracle UU")?.name).toBe("Thassa's Oracle");
  });

  it('tolerates OCR typos in longer names', () => {
    const m = matchTitle(index, 'Krau1 Whipcraker');
    expect(m?.name).toBe('Kraul Whipcracker');
    expect(m!.score).toBeLessThan(1);
    expect(matchTitle(index, 'Llanowar Elues')?.name).toBe('Llanowar Elves');
    expect(matchTitle(index, 'Jace the Mind Scu1ptor')?.name).toBe('Jace, the Mind Sculptor');
  });

  it('maps the front face of a double-faced or adventure card to its full name', () => {
    expect(matchTitle(index, 'Delver of Secrets')?.name).toBe('Delver of Secrets // Insectile Aberration');
    expect(matchTitle(index, 'Bonecrusher Giant 2R')?.name).toBe('Bonecrusher Giant // Stomp');
  });

  it('does not take a short name out of a longer line', () => {
    expect(matchTitle(index, 'Fog')?.name).toBe('Fog');
    expect(matchTitle(index, 'Fog Bank')?.name).toBe('Fog Bank');
    expect(matchTitle(index, 'the fog rolls over everything')?.name).not.toBe('Fog');
  });

  it('rejects junk', () => {
    expect(matchTitle(index, '')).toBeNull();
    expect(matchTitle(index, 'TE — ol')).toBeNull();
    expect(matchTitle(index, 'J | DEE JU AB')).toBeNull();
    expect(matchTitle(index, 'Se')).toBeNull();
    expect(matchTitle(index, 'eo eect rt A err ee')).toBeNull();
  });

  it('prefers the name that explains the whole line over a shorter card name inside it (real OCR misses)', () => {
    expect(matchTitle(index, '( Notii S Wellspring')?.name).toBe("Norn's Wellspring");
    expect(matchTitle(index, 'Kni ht o (Few Benalia')?.name).toBe('Knight of New Benalia');
    expect(matchTitle(index, '| Planar Cleansing S FH XK')?.name).toBe('Planar Cleansing');
    expect(matchTitle(index, 'Wellspring')?.name).toBe('Wellspring');
  });

  it('refuses ambiguous and weak reads rather than guessing (real OCR misses)', () => {
    const idx = buildNameIndex(['Breath of Life', 'Breath of Fire', 'Karakas', 'Pillar of Light']);
    expect(matchTitle(idx, 'breath of t je')).toBeNull();
    expect(matchTitle(idx, 'Breath of Lite')?.name).toBe('Breath of Life');
    expect(matchTitle(idx, 'carakaso')).toBeNull();
    expect(matchTitle(idx, 'Karakas')?.name).toBe('Karakas');
  });

  it('never reads the copyright line or a blank-name Un-card', () => {
    expect(matchTitle(index, '™ & © 2021 Wizards of the Coast')).toBeNull();
    expect(matchTitle(index, 'Wizards of the')).toBeNull();
  });

  it('titleCandidates joins pieces of one printed line, left to right', () => {
    const lines = [
      { text: '(Few Benalia', x0: 319, y0: 89, x1: 670, y1: 188 },
      { text: 'Kni ht o', x0: 82, y0: 93, x1: 313, y1: 157 },
      { text: 'Lk)', x0: 877, y0: 76, x1: 1037, y1: 158 },
      { text: '<N', x0: 852, y0: 169, x1: 1019, y1: 260 },
    ];
    const c = titleCandidates(lines);
    expect(c[0]).toBe('Kni ht o (Few Benalia Lk)');
    expect(c).toEqual(['Kni ht o (Few Benalia Lk)', '<N']);
    expect(bestTitle(index, c)?.name).toBe('Knight of New Benalia');
  });

  it('bestTitle picks the name among the lines sparse OCR returns', () => {
    expect(bestTitle(index, ['Jd', '', 'Sol Ring'])?.name).toBe('Sol Ring');
    expect(bestTitle(index, ['Kraul Whipcracker', 'J | DEE JU AB', 'Se'])?.name).toBe('Kraul Whipcracker');
    expect(bestTitle(index, ['TE — ol'])).toBeNull();
  });
});

const sets = new Set(['c21', 'mkm', 'm15', 'blb', 'neo', 'dsk', '2xm', 'sld', 'one']);

describe('parseCollectorInfo: set code and collector number from the info lines', () => {
  it('reads Commander-style "263 U / C21 • EN" (real OCR output)', () => {
    expect(parseCollectorInfo('eo eect rt A err ee\n263     u\nC21 « EN » MIKE BIEREK', sets)).toEqual({ set: 'c21', cn: '263' });
    expect(parseCollectorInfo('A\n263     U\nC21 EN MIKE BIEREK', sets)).toEqual({ set: 'c21', cn: '263' });
  });

  it('reads 2023+ "U 0213 / MKM • EN" (real OCR output)', () => {
    expect(parseCollectorInfo('U 0213\nMKM «EN % FILIP BURBURAN            i', sets)).toEqual({ set: 'mkm', cn: '213' });
  });

  it('reads 2014–2022 "146/269 C / M15 • EN"', () => {
    expect(parseCollectorInfo('146/269 C\nM15 • EN John Avon', sets)).toEqual({ set: 'm15', cn: '146' });
    expect(parseCollectorInfo('146 / 269 C\nM15 * EN', sets)).toEqual({ set: 'm15', cn: '146' });
  });

  it('fixes characters OCR confuses', () => {
    expect(parseCollectorInfo('146/269 C\nMIS • EN', sets)).toEqual({ set: 'm15', cn: '146' });
    expect(parseCollectorInfo('R 0O26\nBLB*EN', sets)).toEqual({ set: 'blb', cn: '26' });
    expect(parseCollectorInfo('U 0213\nMKMEN FILIP', sets)).toEqual({ set: 'mkm', cn: '213' });
  });

  it('returns what it could read', () => {
    expect(parseCollectorInfo('MKM • EN', sets)).toEqual({ set: 'mkm' });
    expect(parseCollectorInfo('263 U\nXYZ • EN', sets)).toEqual({});
    expect(parseCollectorInfo('', sets)).toEqual({});
    expect(parseCollectorInfo('Sol Ring\nArtifact', sets)).toEqual({});
  });

  it('findCollectorNumber handles each layout', () => {
    expect(findCollectorNumber('263     U')).toBe('263');
    expect(findCollectorNumber('U 0213')).toBe('213');
    expect(findCollectorNumber('146/269 R')).toBe('146');
    expect(findCollectorNumber('0213')).toBe('213');
    expect(findCollectorNumber('A')).toBeNull();
  });

  it('resolveSetCode only returns known sets', () => {
    expect(resolveSetCode('MIS', sets)).toBe('m15');
    expect(resolveSetCode('C2I', sets)).toBe('c21');
    expect(resolveSetCode('ZXM', sets)).toBe('2xm');
    expect(resolveSetCode('0NE', sets)).toBe('one');
    expect(resolveSetCode('XYZ', sets)).toBeNull();
    expect(resolveSetCode('AB', sets)).toBeNull();
  });
});

describe('readInfoText + pickPrinting: the exact printing among the card\'s printings', () => {
  const prints = [
    { set: 'blb', collector_number: '8', id: 'blb-8' },
    { set: 'blb', collector_number: '300', id: 'blb-300' },
    { set: 'ble', collector_number: '12', id: 'ble-12' },
    { set: 'c21', collector_number: '263', id: 'c21-263' },
    { set: 'cmm', collector_number: '410', id: 'cmm-410' },
    { set: 'm15', collector_number: '146', id: 'm15-146' },
  ];

  it('reads the code candidates and the number', () => {
    expect(readInfoText('end of turn.\nC 0008\nBLE « EN wo lustysa Duna')).toEqual({ codes: ['BLE'], cn: '8' });
    expect(readInfoText('263     U\nC21 « EN » MIKE BIEREK')).toEqual({ codes: ['C21'], cn: '263' });
    expect(readInfoText('Sol Ring')).toEqual({ codes: [] });
  });

  it('a misread set code still finds the printing when the number agrees (real OCR: BLB read as BLE)', () => {
    expect(pickPrinting(prints, { codes: ['BLE'], cn: '8' })).toEqual({ print: prints[0], how: 'printing' });
  });

  it('exact code + number', () => {
    expect(pickPrinting(prints, { codes: ['C21'], cn: '263' })?.print.id).toBe('c21-263');
    expect(pickPrinting(prints, { codes: ['M15'], cn: '146' })?.how).toBe('printing');
  });

  it('only one of them: partial', () => {
    expect(pickPrinting(prints, { codes: ['CMM'] })).toEqual({ print: prints[4], how: 'partial' });
    expect(pickPrinting(prints, { codes: [], cn: '263' })).toEqual({ print: prints[3], how: 'partial' });
    // the set is right but the number was misread: the nearest number in that set
    expect(pickPrinting(prints, { codes: ['BLB'], cn: '9' })).toEqual({ print: prints[0], how: 'partial' });
    // no number: the set's regular printing (lowest number), not a later variant
    expect(pickPrinting([prints[1], prints[0]], { codes: ['BLB'] })?.print.id).toBe('blb-8');
    // two easily confused characters still count as the code: "MIS" is M15
    expect(pickPrinting(prints, { codes: ['MIS'], cn: '146' })).toEqual({ print: prints[5], how: 'printing' });
  });

  it('nothing usable: null (the default printing is used)', () => {
    expect(pickPrinting(prints, { codes: [] })).toBeNull();
    expect(pickPrinting(prints, { codes: ['XYZ'], cn: '999' })).toBeNull();
    expect(pickPrinting([], { codes: ['C21'], cn: '263' })).toBeNull();
  });

  it('codeDistance', () => {
    expect(codeDistance('C21', 'c21')).toBe(0);
    expect(codeDistance('BLE', 'blb')).toBe(0.5);
    expect(codeDistance('MIS', 'm15')).toBe(1);
    expect(codeDistance('XYZ', 'm15')).toBe(9);
    expect(codeDistance('M1S', 'm15')).toBe(0.5);
    expect(codeDistance('CMX', 'cmm')).toBe(1);
    expect(codeDistance('C2', 'c21')).toBe(1);
  });
});

describe('guardStep: when a camera read is a new card', () => {
  const run = (reads: ({ name: string; score: number } | null)[], g: ScanGuard = NEW_GUARD) => {
    const added: string[] = [];
    for (const r of reads) {
      const step = guardStep(g, r);
      g = step.guard;
      if (step.add && r) added.push(r.name);
    }
    return { added, guard: g };
  };
  const sol = { name: 'Sol Ring', score: 1 };
  const kraul = { name: 'Kraul Whipcracker', score: 1 };

  it('adds a short name after two reads, a long exact name at once', () => {
    expect(run([sol]).added).toEqual([]);
    expect(run([sol, sol]).added).toEqual(['Sol Ring']);
    expect(run([kraul]).added).toEqual(['Kraul Whipcracker']);
    expect(run([{ name: 'Kraul Whipcracker', score: 0.8 }]).added).toEqual([]);
  });

  it('adds a card once while it stays in front of the camera', () => {
    expect(run([kraul, kraul, kraul, null, kraul]).added).toEqual(['Kraul Whipcracker']);
  });

  it('adds the same card again after it left the camera (a second copy)', () => {
    expect(run([kraul, null, null, kraul]).added).toEqual(['Kraul Whipcracker', 'Kraul Whipcracker']);
    expect(run([sol, sol, null, null, sol, sol]).added).toEqual(['Sol Ring', 'Sol Ring']);
  });

  it('adds a different card without waiting', () => {
    expect(run([kraul, sol, sol]).added).toEqual(['Kraul Whipcracker', 'Sol Ring']);
  });

  it('needs two reads in a row of the same name', () => {
    expect(run([sol, { name: 'Sol Talisman', score: 0.8 }, sol]).added).toEqual([]);
  });
});

describe('camera on/off around a card page opened from the Scan tab', () => {
  const at = (where: CameraInputs['where'], o: Partial<CameraInputs> = {}): CameraInputs => ({ wanted: true, appVisible: true, where, ...o });
  /** feeds the inputs one after another like the Scan screen does; whether the camera runs after each */
  const run = (steps: CameraInputs[]) => {
    let prev = steps[0];
    let hold = false;
    return steps.map((s, i) => {
      if (i > 0) hold = nextCameraHold(prev, s, hold);
      prev = s;
      return cameraRuns(s, hold);
    });
  };

  it('keeps the camera on while a card page opened from the camera view shows, and after Back', () => {
    expect(run([at('showing'), at('covered'), at('showing')])).toEqual([true, true, true]);
  });

  it('turns it off for another tab, also from the card page, and does not start it again under the card page', () => {
    expect(run([at('showing'), at('away')])).toEqual([true, false]);
    expect(run([at('showing'), at('covered'), at('away'), at('covered'), at('showing')])).toEqual([true, true, false, false, true]);
  });

  it('turns it off when the app goes to the background, and keeps it off under the card page when the app is back', () => {
    expect(run([at('showing'), at('covered'), at('covered', { appVisible: false }), at('covered')])).toEqual([true, true, false, false]);
  });

  it('never runs when the camera was not started or was stopped', () => {
    expect(run([at('showing', { wanted: false }), at('covered', { wanted: false })])).toEqual([false, false]);
    expect(run([at('showing'), at('showing', { wanted: false }), at('covered', { wanted: false })])).toEqual([true, false, false]);
  });

  it('a card page opened while the app was in the background does not hold the camera', () => {
    expect(run([at('showing', { appVisible: false }), at('covered')])).toEqual([false, false]);
  });

  it('after the hold timer drops it, the camera stays off under the card page', () => {
    const covered = at('covered');
    expect(nextCameraHold(covered, covered, false)).toBe(false);
    expect(cameraRuns(covered, false)).toBe(false);
    expect(CAMERA_HOLD_MS).toBe(60_000);
  });
});

describe('does the camera start by itself?', () => {
  it('opening the Scan tab follows the setting, also with a card page still open in it', () => {
    expect(cameraWanted('away', 'showing', false, true)).toBe(true);
    expect(cameraWanted('away', 'covered', false, true)).toBe(true);
    expect(cameraWanted('away', 'showing', true, false)).toBe(false);
  });

  it('on the tab, and after leaving it, only Start camera and Stop camera change it', () => {
    expect(cameraWanted('covered', 'showing', false, true)).toBe(false); // stopped, looked at a card, back
    expect(cameraWanted('covered', 'showing', true, false)).toBe(true); // started by hand, looked at a card, back
    expect(cameraWanted('showing', 'away', true, false)).toBe(true);
    expect(cameraWanted('showing', 'showing', false, true)).toBe(false);
  });
});

describe('geometry', () => {
  it('guideRect fits a card outline in the view', () => {
    const g = guideRect({ w: 390, h: 520 });
    expect(g.h).toBeCloseTo(520 * 0.9);
    expect(g.w).toBeCloseTo((520 * 0.9 * 63) / 88);
    expect(g.x).toBeCloseTo((390 - g.w) / 2);
  });

  it('viewToSource undoes object-fit: cover', () => {
    // portrait 1080×1920 camera in a 390×520 view: scaled to 390×693, top and bottom cut off
    const r = viewToSource({ x: 0, y: 0, w: 390, h: 520 }, { w: 390, h: 520 }, { w: 1080, h: 1920 });
    expect(r.x).toBeCloseTo(0);
    expect(r.w).toBeCloseTo(1080);
    expect(r.y).toBeCloseTo((1920 - (520 * 1080) / 390) / 2);
    expect(r.h).toBeCloseTo((520 * 1080) / 390);
  });

  it('band and clampRect', () => {
    const t = band({ x: 100, y: 200, w: 630, h: 880 }, TITLE_BAND);
    expect(t.y).toBeCloseTo(200 - 0.03 * 880);
    expect(t.w).toBeCloseTo(1.04 * 630);
    expect(clampRect({ x: -10, y: -5, w: 50, h: 50 }, { w: 30, h: 100 })).toEqual({ x: 0, y: 0, w: 30, h: 45 });
  });
});

describe('pixels for OCR', () => {
  // 120 × 40: a black border (top 12 rows), a light name plate with a dark 3-px stroke at rows 22–24
  const w = 120;
  const h = 40;
  const img = new Uint8Array(w * h).map((_, i) => {
    const y = Math.floor(i / w);
    const x = i % w;
    if (y < 12) return 20;
    if (y >= 22 && y <= 24 && x >= 30 && x < 90) return 40;
    return 215;
  });

  it('boxBlur3 keeps an even picture even and spreads a dot', () => {
    expect([...boxBlur3(new Float32Array(50).fill(100), 10, 5, 2)].every((v) => Math.abs(v - 100) < 1e-3)).toBe(true);
    const dot = new Float32Array(81);
    dot[40] = 81;
    const b = boxBlur3(dot, 9, 9, 1);
    expect(b[40]).toBeLessThan(81);
    expect(b[40]).toBeGreaterThan(b[0]);
    expect(b.reduce((s, v) => s + v, 0)).toBeCloseTo(81, 0);
  });

  it('flattening turns the black border white but keeps the stroke dark', () => {
    const plain = prepPixels(img, w, h, { invert: false, flatten: false });
    const flat = prepPixels(img, w, h, { invert: false, flatten: true });
    const at = (a: Uint8ClampedArray, x: number, y: number) => a[y * w + x];
    expect(at(plain, 60, 3)).toBeLessThan(40); // border stays black without flattening
    expect(at(flat, 60, 3)).toBeGreaterThan(200); // ... and turns white with it
    expect(at(flat, 60, 23)).toBeLessThan(120); // the stroke stays dark
    expect(at(flat, 60, 32)).toBeGreaterThan(200); // the plate is white
  });

  it('looksInverted: light text on a dark ground', () => {
    const dark = new Uint8Array(w * h).map((_, i) => (Math.floor(i / w) === 20 && i % 7 === 0 ? 230 : 25));
    expect(looksInverted(dark, w, h)).toBe(true);
    expect(looksInverted(img, w, h, 0.5)).toBe(false);
  });
});
