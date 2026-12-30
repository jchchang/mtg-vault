import { describe, expect, it } from 'vitest';
import { buildTreatments } from '../../scripts/lib/catalog.mjs';
import { finishLabel, savedFinishLabel, TreatmentDB, treatmentTag } from './treatments';
import type { Finish } from './types';

/** finishes and promo_types exactly as Scryfall lists them for real printings (December 2026) */
const PRINTINGS: [string, { finishes: Finish[]; promo_types?: string[] }, string[]][] = [
  ['The One Ring LTR #246, regular', { finishes: ['nonfoil', 'foil'], promo_types: ['universesbeyond'] }, ['Normal', 'Foil']],
  ['The One Ring LTR #791, only in surge foil', { finishes: ['foil'], promo_types: ['universesbeyond', 'surgefoil'] }, ['Surge Foil']],
  ['The One Ring LTR #697, normal or silver foil', { finishes: ['nonfoil', 'foil'], promo_types: ['silverfoil', 'scroll'] }, ['Normal', 'Silver Foil']],
  ['Stingcaster Mage FRA #457', { finishes: ['foil'], promo_types: ['boosterfun', 'facetfoil'] }, ['Facet Foil']],
  ['Doubling Season FDN #438', { finishes: ['foil'], promo_types: ['japanshowcase', 'boosterfun', 'fracturefoil'] }, ['Fracture Foil']],
  ['Uurg, Spawn of Turg DMU #365', { finishes: ['foil'], promo_types: ['textured'] }, ['Textured Foil']],
  ['Jace, the Perfected Mind ONE #360, two tags', { finishes: ['foil'], promo_types: ['oilslick', 'raisedfoil'] }, ['Oil Slick Raised Foil']],
  ['Mesmeric Orb BRR #94z, serialized', { finishes: ['foil'], promo_types: ['serialized', 'doublerainbow'] }, ['Double Rainbow Foil']],
  ['Marketback Walker DFT #498', { finishes: ['foil'], promo_types: ['firstplacefoil'] }, ['First-Place Foil']],
  ['Strategic Planning STA #83, three finishes', { finishes: ['nonfoil', 'foil', 'etched'] }, ['Normal', 'Foil', 'Etched']],
  ['Doubling Season CMM #557', { finishes: ['etched'], promo_types: ['boosterfun'] }, ['Etched']],
  ['Omo, Queen of Vesuva M3C #149, listed as etched but ripple foil', { finishes: ['etched'], promo_types: ['ripplefoil', 'thick'] }, ['Ripple Foil']],
  ['Coalition Relic PLST #M3C-286, normal reprint keeping the tag', { finishes: ['nonfoil'], promo_types: ['ripplefoil'] }, ['Normal']],
  ['God-Eternal Bontu PS19 #92', { finishes: ['nonfoil'], promo_types: ['convention', 'glossy'] }, ['Glossy']],
  ['The One Ring LTR #0, the one of one', { finishes: ['foil'], promo_types: ['serialized'] }, ['Serialized']],
];

describe('finishLabel: what each price column of a printing is called', () => {
  it.each(PRINTINGS)('%s', (_name, card, labels) => {
    expect(card.finishes.map((f) => finishLabel(card, f))).toEqual(labels);
  });

  it('names a foil type that did not exist when this was written', () => {
    expect(finishLabel({ finishes: ['foil'], promo_types: ['prismfoil'] }, 'foil')).toBe('Prism Foil');
  });

  it('with a foil and an etched version, the special tag names the foil one', () => {
    const card = { finishes: ['foil', 'etched'] as Finish[], promo_types: ['halofoil'] };
    expect(card.finishes.map((f) => finishLabel(card, f))).toEqual(['Halo Foil', 'Etched']);
  });
});

describe('treatments.json: names for cards saved before they carried their treatment', () => {
  const cards = [
    { tcgplayer_id: 517966, finishes: ['foil'], promo_types: ['surgefoil'] },
    { tcgplayer_id: 487805, finishes: ['nonfoil', 'foil'], promo_types: ['universesbeyond'] },
    { tcgplayer_id: 526443, finishes: ['nonfoil', 'foil'], promo_types: ['silverfoil', 'scroll'] },
    { tcgplayer_etched_id: 553021, finishes: ['etched'], promo_types: ['ripplefoil', 'thick'] },
    { tcgplayer_id: 721454, finishes: ['nonfoil'], promo_types: ['ripplefoil'] },
    { tcgplayer_id: 480100, finishes: ['foil'], promo_types: ['oilslick', 'raisedfoil'] },
    { finishes: ['foil'], promo_types: ['surgefoil'] }, // not sold on TCGplayer: no id to look it up by
  ];
  const db = new TreatmentDB(JSON.parse(JSON.stringify(buildTreatments(cards))));

  it('finds the treatment by TCGplayer product', () => {
    expect([517966, 526443, 480100].map((id) => savedFinishLabel('foil', { tcg: id }, db))).toEqual(['Surge Foil', 'Silver Foil', 'Oil Slick Raised Foil']);
  });
  it('plain printings keep Normal / Foil', () => {
    expect(savedFinishLabel('foil', { tcg: 487805 }, db)).toBe('Foil');
    expect(savedFinishLabel('nonfoil', { tcg: 526443 }, db)).toBe('Normal');
    expect(savedFinishLabel('nonfoil', { tcg: 721454 }, db)).toBe('Normal');
  });
  it('looks an etched copy up by its own product id', () => {
    expect(savedFinishLabel('etched', { tcg: null, tcgE: 553021 }, db)).toBe('Ripple Foil');
    expect(savedFinishLabel('etched', { tcg: 517966, tcgE: 1 }, db)).toBe('Etched');
  });
  it('a treatment saved with the card wins, and works before the file has loaded', () => {
    expect(savedFinishLabel('foil', { tcg: 487805, ft: 'halofoil' }, db)).toBe('Halo Foil');
    expect(savedFinishLabel('foil', { tcg: 517966, ft: 'surgefoil' }, null)).toBe('Surge Foil');
    expect(savedFinishLabel('foil', { tcg: 517966, ft: null }, db)).toBe('Foil');
    expect(savedFinishLabel('foil', { tcg: 517966 }, null)).toBe('Foil');
  });
});

it('treatmentTag is what gets saved with a card', () => {
  expect(PRINTINGS.map(([, card]) => treatmentTag(card))).toEqual([
    null, 'surgefoil', 'silverfoil', 'facetfoil', 'fracturefoil', 'textured', 'oilslick', 'doublerainbow', 'firstplacefoil', null, null, 'ripplefoil', null, 'glossy', 'serialized',
  ]);
});
