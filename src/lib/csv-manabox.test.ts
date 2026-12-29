import { describe, expect, it } from 'vitest';
import { parseCsv, toCsv } from './csv';
import { MANABOX_COLLECTION_HEADERS, MANABOX_LIST_HEADERS, parseCollectionCsv, toManaBoxCollectionCsv, toManaBoxListCsv } from './manabox';
import { normalizeCondition, normalizeFinish, normalizeLang, parsePrice } from './normalize';
import type { CardList, Entry } from './types';

// Real ManaBox exports (2026 format) — see README "ManaBox compatibility".
const MANABOX_LIST = `Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Purchase price,Misprint,Altered,Signed,Condition,Language,Proxy,Purchase price currency,Added
Rushwood Grove,MMQ,Mercadian Masques,325,normal,uncommon,1,34085,c315c72c-3e2f-4aff-b7d7-2f709ccec332,0.53,false,false,false,near_mint,en,false,EUR,2026-01-01T00:00:00.000Z
Irrigation Ditch,INV,Invasion,324,normal,common,1,33009,977f1b44-166c-4faf-8a7b-d431707e90ce,0.21,false,false,false,good,de,false,EUR,2026-01-01T00:00:00.000Z
"Atraxa, Praetors' Voice",2X2,Double Masters 2022,190,foil,mythic,2,1,d0d33d52-3d28-4635-b985-51e126289259,12.5,false,true,false,played,zh_CN,true,USD,2026-02-03T04:05:06.000Z
`;

const MANABOX_COLLECTION = `Binder Name,Binder Type,Name,Set code,Set name,Collector number,Foil,Rarity,Quantity,ManaBox ID,Scryfall ID,Purchase price,Misprint,Altered,Signed,Condition,Language,Proxy,Purchase price currency,Added
Sell List,list,Irrigation Ditch,INV,Invasion,324,normal,common,1,33009,977f1b44-166c-4faf-8a7b-d431707e90ce,0.21,false,false,false,good,de,false,EUR,2026-01-01T00:00:00.000Z
Main Binder,binder,Sol Ring,CMM,Commander Masters,410,etched,uncommon,3,9,a9f9c279-e382-4feb-9575-196e7cf5d7dc,,false,false,false,near_mint,en,false,USD,2026-01-01T00:00:00.000Z
`;

describe('csv', () => {
  it('parses quoted fields, escaped quotes, embedded newlines, BOM and CRLF', () => {
    const rows = parseCsv('\uFEFFa,b,c\r\n"x, y","he said ""hi""","multi\nline"\r\n');
    expect(rows).toEqual([
      ['a', 'b', 'c'],
      ['x, y', 'he said "hi"', 'multi\nline'],
    ]);
  });
  it('detects semicolon delimiters (European Excel)', () => {
    expect(parseCsv('Name;Quantity\nSol Ring;2\n')).toEqual([
      ['Name', 'Quantity'],
      ['Sol Ring', '2'],
    ]);
  });
  it('round-trips through toCsv', () => {
    const csv = toCsv(['Name', 'Note'], [["Atraxa, Praetors' Voice", 'a "quote"']]);
    expect(parseCsv(csv)).toEqual([
      ['Name', 'Note'],
      ["Atraxa, Praetors' Voice", 'a "quote"'],
    ]);
  });
});

describe('normalize', () => {
  it('maps conditions from ManaBox, TCGplayer and Cardmarket spellings', () => {
    expect(normalizeCondition('near_mint')).toBe('near_mint');
    expect(normalizeCondition('NM')).toBe('near_mint');
    expect(normalizeCondition('Lightly Played')).toBe('light_played');
    expect(normalizeCondition('light_played')).toBe('light_played');
    expect(normalizeCondition('EX')).toBe('excellent');
    expect(normalizeCondition('Damaged')).toBe('poor');
    expect(normalizeCondition('')).toBe('near_mint');
  });
  it('maps languages and finishes', () => {
    expect(normalizeLang('zh_CN')).toBe('zhs');
    expect(normalizeLang('Japanese')).toBe('ja');
    expect(normalizeLang('de')).toBe('de');
    expect(normalizeFinish('normal')).toBe('nonfoil');
    expect(normalizeFinish('foil')).toBe('foil');
    expect(normalizeFinish('etched')).toBe('etched');
    expect(normalizeFinish('true')).toBe('foil');
    expect(normalizeFinish('Non-foil')).toBe('nonfoil');
  });
  it('parses US and EU price formats', () => {
    expect(parsePrice('$1,234.50')).toBe(1234.5);
    expect(parsePrice('1.234,50 €')).toBe(1234.5);
    expect(parsePrice('12,5')).toBe(12.5);
    expect(parsePrice('')).toBeNull();
  });
});

describe('ManaBox CSV import', () => {
  it('reads a ManaBox list export', () => {
    const r = parseCollectionCsv(MANABOX_LIST);
    expect(r.isManaBox).toBe(true);
    expect(r.hasBinders).toBe(false);
    expect(r.errors).toEqual([]);
    expect(r.rows).toHaveLength(3);
    const atraxa = r.rows[2];
    expect(atraxa).toMatchObject({
      name: "Atraxa, Praetors' Voice",
      setCode: '2x2',
      cn: '190',
      scryfallId: 'd0d33d52-3d28-4635-b985-51e126289259',
      qty: 2,
      finish: 'foil',
      cond: 'played',
      lang: 'zhs',
      price: 12.5,
      cur: 'USD',
      altered: true,
      proxy: true,
    });
    expect(r.rows[1]).toMatchObject({ cond: 'good', lang: 'de', cur: 'EUR' });
  });

  it('reads a ManaBox whole-collection export with binders', () => {
    const r = parseCollectionCsv(MANABOX_COLLECTION);
    expect(r.hasBinders).toBe(true);
    expect(r.rows.map((x) => [x.binderName, x.binderType, x.finish, x.qty])).toEqual([
      ['Sell List', 'list', 'nonfoil', 1],
      ['Main Binder', 'binder', 'etched', 3],
    ]);
    expect(r.rows[1].price).toBeNull();
  });

  it('reads other apps (Moxfield-style headers with lower-case Edition codes)', () => {
    const r = parseCollectionCsv('Count,Name,Edition,Condition,Language,Foil,Collector Number\n4,Lightning Bolt,m10,Near Mint,English,foil,146\n');
    expect(r.rows[0]).toMatchObject({ qty: 4, name: 'Lightning Bolt', setCode: 'm10', cn: '146', finish: 'foil', cond: 'near_mint', lang: 'en' });
  });

  it('reports rows it cannot use', () => {
    const r = parseCollectionCsv('Name,Quantity\nSol Ring,abc\n,2\n');
    expect(r.rows).toHaveLength(0);
    expect(r.errors.map((e) => e.line)).toEqual([2, 3]);
  });
});

const entry = (over: Partial<Entry>): Entry => ({
  id: 'x',
  l: 'b1',
  sid: 'a9f9c279-e382-4feb-9575-196e7cf5d7dc',
  oid: 'o',
  name: 'Sol Ring',
  set: 'cmm',
  setName: 'Commander Masters',
  cn: '410',
  lang: 'en',
  finish: 'nonfoil',
  qty: 1,
  board: 'main',
  cond: 'near_mint',
  addedAt: Date.UTC(2026, 0, 2),
  updatedAt: 0,
  c: { type: 'Artifact', mana: '{1}', cmc: 1, colors: [], ci: [], rarity: 'uncommon' },
  ...over,
});

describe('ManaBox CSV export', () => {
  it('writes the exact ManaBox list header and values', () => {
    const csv = toManaBoxListCsv([entry({ finish: 'foil', qty: 2, price: 3, cur: 'USD', lang: 'zhs', cond: 'light_played' })]);
    const [header, row] = parseCsv(csv);
    expect(header).toEqual(MANABOX_LIST_HEADERS);
    expect(row).toEqual([
      'Sol Ring', 'CMM', 'Commander Masters', '410', 'foil', 'uncommon', '2', '', 'a9f9c279-e382-4feb-9575-196e7cf5d7dc',
      '3.00', 'false', 'false', 'false', 'light_played', 'zh_CN', 'false', 'USD', '2026-01-02T00:00:00.000Z',
    ]);
  });

  it('writes the whole-collection format and re-imports losslessly', () => {
    const lists: CardList[] = [
      { id: 'b1', name: 'Main Binder', type: 'binder', createdAt: 0, updatedAt: 0 },
      { id: 'l1', name: 'Trade, "Sell" List', type: 'list', createdAt: 0, updatedAt: 0 },
    ];
    const csv = toManaBoxCollectionCsv(
      [entry({}), entry({ l: 'l1', name: "Atraxa, Praetors' Voice", set: '2x2', cn: '190', finish: 'etched', qty: 3, cond: 'poor', proxy: true })],
      lists,
    );
    expect(parseCsv(csv)[0]).toEqual(MANABOX_COLLECTION_HEADERS);
    const back = parseCollectionCsv(csv);
    expect(back.errors).toEqual([]);
    expect(back.rows.map((r) => [r.binderName, r.binderType, r.name, r.setCode, r.cn, r.finish, r.qty, r.cond, r.proxy])).toEqual([
      ['Main Binder', 'binder', 'Sol Ring', 'cmm', '410', 'nonfoil', 1, 'near_mint', false],
      ['Trade, "Sell" List', 'list', "Atraxa, Praetors' Voice", '2x2', '190', 'etched', 3, 'poor', true],
    ]);
  });
});
