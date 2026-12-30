import { describe, expect, it, vi } from 'vitest';
import { scannedFinish, type ScannedCard, scannedFromCard } from './scanned';
import { defaultFinish, snapFromCard } from './scryfall';
import { buildEntry } from './store';
import type { ScryfallCard } from './types';

// buildEntry is plain data: keep Firebase from starting
vi.mock('./firebase', () => ({ auth: {}, db: {} }));

const card = (over: Partial<ScryfallCard>): ScryfallCard => ({
  id: 'd5806e68-1054-458e-866d-1f2470f682b2',
  oracle_id: '3aa83ed2-f48b-4ce6-a614-2c54ddf50538',
  name: 'The One Ring',
  lang: 'en',
  layout: 'normal',
  set: 'ltr',
  set_name: 'The Lord of the Rings: Tales of Middle-earth',
  collector_number: '246',
  rarity: 'mythic',
  color_identity: [],
  legalities: {},
  finishes: ['nonfoil', 'foil'],
  promo_types: ['universesbeyond'],
  tcgplayer_id: 487805,
  prices: { usd: '117.43', usd_foil: '127.86', usd_etched: null, eur: '111.62', eur_foil: '123.99' },
  ...over,
});
const REGULAR = card({});
/** LTR #791 only exists in surge foil */
const SURGE = card({
  id: '6e817a37-235f-46fd-b857-9003b2264d10',
  collector_number: '791',
  finishes: ['foil'],
  promo_types: ['boosterfun', 'surgefoil', 'universesbeyond'],
  tcgplayer_id: 517966,
  prices: { usd: null, usd_foil: '300.90', usd_etched: null, eur: null, eur_foil: '318.54' },
});
const ETCHED = card({ finishes: ['etched'], promo_types: [], prices: { usd: null, usd_foil: null, usd_etched: '12.00', eur: null, eur_foil: null } });

describe('the finish a card gets when none was chosen', () => {
  it('Normal if the printing exists in Normal, else what it does exist in', () => {
    expect(defaultFinish(REGULAR)).toBe('nonfoil');
    expect(defaultFinish(card({ finishes: ['foil', 'nonfoil'] }))).toBe('nonfoil');
    expect(defaultFinish(SURGE)).toBe('foil');
    expect(defaultFinish(ETCHED)).toBe('etched');
    expect(defaultFinish(card({ finishes: undefined }))).toBe('nonfoil');
  });

  it('a card added without choosing (Scan → Add all) is saved in that finish', () => {
    expect(buildEntry('l1', REGULAR, { qty: 2 })).toMatchObject({ finish: 'nonfoil', qty: 2 });
    expect(buildEntry('l1', SURGE)).toMatchObject({ finish: 'foil', c: { usdF: 300.9, ft: 'surgefoil' } });
    expect(buildEntry('l1', ETCHED).finish).toBe('etched');
    expect(buildEntry('l1', REGULAR, { finish: 'foil' }).finish).toBe('foil');
  });
});

describe('saved cards remember their special finish', () => {
  it('as its tag, or null when the finishes are plain', () => {
    expect(snapFromCard(SURGE).ft).toBe('surgefoil');
    expect(snapFromCard(REGULAR).ft).toBeNull();
  });
});

describe('Scanned rows', () => {
  it('keep the finish they are priced and added as, and its name', () => {
    expect(scannedFromCard(SURGE, 'printing', 1)).toMatchObject({ finish: 'foil', c: { ft: 'surgefoil', usdF: 300.9 } });
    expect(scannedFromCard(REGULAR, 'printing', 1)).toMatchObject({ finish: 'nonfoil', c: { ft: null } });
    expect(scannedFinish(scannedFromCard(ETCHED, 'name', 1))).toBe('etched');
  });

  it('scanned before finishes were stored: the finish that has a price', () => {
    const old = (c: ScryfallCard): ScannedCard => {
      const { finish: _finish, ...row } = scannedFromCard(c, 'printing', 1);
      return row;
    };
    expect(scannedFinish(old(SURGE))).toBe('foil');
    expect(scannedFinish(old(ETCHED))).toBe('etched');
    expect(scannedFinish(old(REGULAR))).toBe('nonfoil');
    expect(scannedFinish(old(card({ prices: {} })))).toBe('nonfoil');
  });
});
