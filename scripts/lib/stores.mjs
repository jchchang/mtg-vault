/**
 * Pure helpers for the extra price sources built by scripts/build-data.mjs:
 *   - Card Kingdom retail prices + exact product URLs (api.cardkingdom.com public price list)
 *   - Cardmarket trend prices (Scryfall bulk data)
 *   - Bank of Taiwan daily exchange rates (NT$ conversion)
 * Kept free of I/O so they can be unit tested (src/lib/stores.test.ts).
 */

/** Card Kingdom URL slug. Must match ckSlug() in src/lib/stores.ts (a test asserts they agree). */
export function ckSlug(s) {
  return String(s)
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/['\u2019]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

const frontName = (name) => String(name).split(' // ')[0];
const toCents = (v) => {
  const n = typeof v === 'number' ? v : parseFloat(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n * 100) : 0;
};

/**
 * Bank of Taiwan "flcsv" daily rates → rates relative to USD, from the mid of the spot buy/sell quotes.
 * Row layout: CUR,本行買入,cash,spot,fwd…,本行賣出,cash,spot,fwd…
 * @returns {{ USD: 1, TWD: number, EUR?: number, JPY?: number }}
 */
export function parseBotRates(csv) {
  const twdPer = {};
  for (const line of String(csv).replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const cells = line.split(',').map((c) => c.trim());
    const cur = cells[0];
    if (!/^[A-Z]{3}$/.test(cur)) continue;
    const sellAt = cells.indexOf('本行賣出');
    if (cells[1] !== '本行買入' || sellAt < 0) continue;
    const buy = parseFloat(cells[3]);
    const sell = parseFloat(cells[sellAt + 2]);
    if (buy > 0 && sell > 0) twdPer[cur] = (buy + sell) / 2;
  }
  if (!twdPer.USD) throw new Error('Bank of Taiwan CSV has no USD spot rate');
  const rates = { USD: 1, TWD: round6(twdPer.USD) };
  for (const cur of ['EUR', 'JPY']) if (twdPer[cur]) rates[cur] = round6(twdPer.USD / twdPer[cur]);
  return rates;
}
const round6 = (n) => Math.round(n * 1e6) / 1e6;

/**
 * Joins Card Kingdom rows and Scryfall cards into one table keyed by TCGplayer product id
 * (the id every collection entry already carries), so the app can look prices up like prices.json.
 *
 * @param {object} p
 * @param {Iterable<{id:string,name:string,tcgplayer_id?:number,prices?:{eur?:string|null,eur_foil?:string|null}}>} p.cards  Scryfall default_cards
 * @param {Iterable<{scryfall_id?:string,is_foil?:string|boolean,price_retail?:string,url?:string}>} p.ckRows  Card Kingdom pricelist data
 */
export function buildStoreTable({ cards, ckRows }) {
  const bySid = new Map(); // scryfall id → { tcg, base }
  const rows = new Map(); // tcg id → row
  const row = (tcg) => {
    let r = rows.get(tcg);
    if (!r) rows.set(tcg, (r = { ckN: 0, ckF: 0, cmN: 0, cmF: 0, edN: '', sufN: '', edF: '', sufF: '' }));
    return r;
  };
  let cmCount = 0;
  for (const c of cards) {
    if (!c.tcgplayer_id) continue;
    bySid.set(c.id, { tcg: c.tcgplayer_id, base: ckSlug(frontName(c.name)) });
    const eur = toCents(c.prices?.eur);
    const eurF = toCents(c.prices?.eur_foil);
    if (eur || eurF) {
      const r = row(c.tcgplayer_id);
      if (eur && !r.cmN) r.cmN = eur;
      if (eurF && !r.cmF) r.cmF = eurF;
      cmCount++;
    }
  }
  let ckCount = 0;
  let unmatched = 0;
  for (const ck of ckRows) {
    const card = ck.scryfall_id && bySid.get(ck.scryfall_id);
    const m = /^mtg\/([^/]+)\/(.+)$/.exec(ck.url || '');
    const price = toCents(ck.price_retail);
    if (!card || !m || !price) {
      unmatched++;
      continue;
    }
    const foil = String(ck.is_foil) === 'true';
    const [, edition, slug] = m;
    const r = row(card.tcg);
    const cur = foil ? r.ckF : r.ckN;
    const curEd = foil ? r.edF : r.edN;
    // Card Kingdom sometimes maps a reprint (e.g. "The List") to the original printing: prefer the original edition,
    // otherwise the cheaper copy.
    const isReprintBin = (ed) => /(^|-)(the-list|mystery-booster)/.test(ed);
    const better = !cur || (isReprintBin(curEd) && !isReprintBin(edition)) || (isReprintBin(curEd) === isReprintBin(edition) && price < cur);
    if (!better) continue;
    // URL = mtg/<edition>/<slug>; slug is usually slugified name + suffix ("-foil", "-judge-foil", …)
    const suffix = slug.startsWith(card.base) ? slug.slice(card.base.length) : null;
    if (foil) Object.assign(r, { ckF: price, edF: edition, sufF: suffix ?? `=${slug}` });
    else Object.assign(r, { ckN: price, edN: edition, sufN: suffix ?? `=${slug}` });
    ckCount++;
  }
  return { rows, ckCount, cmCount, unmatched };
}

/**
 * Compact encoding: editions and suffixes become indexes into shared tables; rows are delta-encoded by tcg id:
 *   r: [dTcg, ckN, ckF, cmN, cmF, edN, sufN, edF, sufF, …]   (cents; ed = index+1, 0 = none)
 *   ov: { "<tcg>N" | "<tcg>F": full Card Kingdom slug } for the rare slugs that don't start with the card name
 */
export function encodeStoreTable(rows) {
  const eds = [];
  const edIdx = new Map();
  const sufs = [''];
  const sufIdx = new Map([['', 0]]);
  const ov = {};
  const ed = (e) => {
    if (!e) return 0;
    if (!edIdx.has(e)) edIdx.set(e, eds.push(e));
    return edIdx.get(e);
  };
  const suf = (s, key) => {
    if (s.startsWith('=')) {
      ov[key] = s.slice(1);
      return 0;
    }
    if (!sufIdx.has(s)) sufIdx.set(s, sufs.push(s) - 1);
    return sufIdx.get(s);
  };
  const out = [];
  let prev = 0;
  for (const tcg of [...rows.keys()].sort((a, b) => a - b)) {
    const r = rows.get(tcg);
    out.push(tcg - prev, r.ckN, r.ckF, r.cmN, r.cmF, ed(r.edN), r.edN ? suf(r.sufN, `${tcg}N`) : 0, ed(r.edF), r.edF ? suf(r.sufF, `${tcg}F`) : 0);
    prev = tcg;
  }
  return { eds, sufs, ov, r: out };
}
