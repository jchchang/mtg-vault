#!/usr/bin/env node
/**
 * Builds the static data files the web app needs but cannot fetch from the browser
 * (the upstream APIs do not send CORS headers):
 *
 *   prices.json   TCGplayer Low / Mid / Market prices for every MTG product (via tcgcsv.com)
 *   stores.json   Card Kingdom retail prices + product URLs (api.cardkingdom.com public price list) and
 *                 Cardmarket trend prices (Scryfall bulk data), keyed by TCGplayer product id
 *   treatments.json  Special finishes (surge foil, textured foil, …) by TCGplayer product id (Scryfall bulk data),
 *                 for cards saved before the app stored them
 *   thumbs.bin    Which picture belongs to a card name, for the type-ahead lists (Scryfall bulk data)
 *   scan.bin.gz   The scanner's table: what every card looks like, its printings and their set symbols, computed from
 *                 Scryfall's pictures. scan-refs.bin holds the same numbers for the next build, which then only fetches
 *                 the pictures of new cards; without it (the first time) all of them, about 71,000 small ones
 *   bracket.json  Commander bracket inputs: Game Changers, mass land denial, extra turns,
 *                 tutors (Scryfall Tagger) and two-card combos (Commander Spellbook)
 *   meta.json     Timestamps + counts + Bank of Taiwan exchange rates, polled by the app to know when to refresh
 *
 * Usage: node scripts/build-data.mjs --out public/data [--fallback-base https://host/app/data]
 *
 * If an upstream source fails, the previous deployed file is downloaded from
 * --fallback-base so a transient outage never ships an empty dataset.
 */
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { Readable } from 'node:stream';
import { createGunzip, gzipSync } from 'node:zlib';
import { ThumbDB } from '../src/lib/thumbs.ts';
import { buildThumbs, buildTreatments } from './lib/catalog.mjs';
import { netsName, pictureService } from './lib/scan-pictures.mjs';
import { buildScanTable, readScanRefs } from './lib/scan-table.mjs';
import { buildStoreTable, encodeStoreTable, parseBotRates } from './lib/stores.mjs';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, i, arr) => {
    if (cur.startsWith('--')) acc.push([cur.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : 'true']);
    return acc;
  }, []),
);
const OUT = args.out || 'public/data';
const FALLBACK = args['fallback-base'] || '';
const UA = process.env.BUILD_USER_AGENT || 'MTGVault-DataBuilder/1.0 (+https://github.com/jchchang/mtg-vault)';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function fetchJson(url, { retries = 4, init = {}, timeoutMs = 30000 } = {}) {
  let lastErr;
  for (let attempt = 0; attempt <= retries; attempt++) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), timeoutMs);
    try {
      const res = await fetch(url, {
        ...init,
        signal: ctrl.signal,
        headers: { 'User-Agent': UA, Accept: 'application/json', ...(init.headers || {}) },
      });
      if (res.status === 429 || res.status >= 500) throw new Error(`HTTP ${res.status} for ${url}`);
      if (!res.ok) {
        const body = await res.text().catch(() => '');
        const err = new Error(`HTTP ${res.status} for ${url}: ${body.slice(0, 200)}`);
        err.fatal = true;
        throw err;
      }
      return { json: await res.json(), headers: res.headers };
    } catch (e) {
      lastErr = e;
      if (e.fatal) break;
      await sleep(500 * 2 ** attempt);
    } finally {
      clearTimeout(t);
    }
  }
  throw lastErr;
}

async function mapLimit(items, limit, fn) {
  const results = new Array(items.length);
  let next = 0;
  const workers = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const i = next++;
      results[i] = await fn(items[i], i);
    }
  });
  await Promise.all(workers);
  return results;
}

const cents = (v) => (typeof v === 'number' && Number.isFinite(v) && v > 0 ? Math.round(v * 100) : 0);

/** Flat, delta-encoded rows: [dId, low, mid, market, dId, low, mid, market, ...] (cents, 0 = n/a). */
function encodeRows(map) {
  const ids = [...map.keys()].sort((a, b) => a - b);
  const out = [];
  let prev = 0;
  for (const id of ids) {
    const [low, mid, mkt] = map.get(id);
    out.push(id - prev, low, mid, mkt);
    prev = id;
  }
  return out;
}

async function buildPrices() {
  const base = 'https://tcgcsv.com/tcgplayer/1';
  const { json: groupsJson, headers } = await fetchJson(`${base}/groups`);
  const groups = groupsJson.results || [];
  if (groups.length < 100) throw new Error(`Suspiciously few TCGplayer groups: ${groups.length}`);
  const normal = new Map();
  const foil = new Map();
  const subtypes = new Map();
  let failedGroups = 0;
  await mapLimit(groups, 6, async (g) => {
    try {
      const { json } = await fetchJson(`${base}/${g.groupId}/prices`);
      for (const p of json.results || []) {
        const row = [cents(p.lowPrice), cents(p.midPrice), cents(p.marketPrice)];
        if (!row[0] && !row[1] && !row[2]) continue;
        const st = (p.subTypeName || 'Normal').toLowerCase();
        subtypes.set(st, (subtypes.get(st) || 0) + 1);
        if (st.includes('foil')) foil.set(p.productId, row);
        else normal.set(p.productId, row);
      }
    } catch (e) {
      failedGroups++;
      console.warn(`  ! prices for group ${g.groupId} (${g.name}) failed: ${e.message}`);
    }
  });
  if (failedGroups > groups.length * 0.05) throw new Error(`${failedGroups}/${groups.length} TCGplayer groups failed`);
  console.log(`  subtypes: ${JSON.stringify(Object.fromEntries(subtypes))}`);
  return {
    v: 1,
    source: 'TCGplayer via tcgcsv.com',
    updated: new Date().toISOString(),
    asOf: headers.get('last-modified') ? new Date(headers.get('last-modified')).toISOString() : null,
    groups: groups.length,
    count: { normal: normal.size, foil: foil.size },
    n: encodeRows(normal),
    f: encodeRows(foil),
  };
}

let lastScryfall = 0;
async function scryfall(url) {
  const wait = lastScryfall + 120 - Date.now();
  if (wait > 0) await sleep(wait);
  lastScryfall = Date.now();
  return (await fetchJson(url)).json;
}

async function scryfallSearchAll(query) {
  let url = `https://api.scryfall.com/cards/search?unique=cards&order=name&q=${encodeURIComponent(query)}`;
  const cards = [];
  while (url) {
    const page = await scryfall(url);
    cards.push(...(page.data || []));
    url = page.has_more ? page.next_page : null;
  }
  return cards;
}

async function spellbookTwoCardCombos() {
  const q = 'cards=2 (result:infinite or result:"win the game") legal:commander';
  let url = `https://backend.commanderspellbook.com/variants/?limit=100&q=${encodeURIComponent(q)}`;
  const out = [];
  let pages = 0;
  while (url) {
    const { json } = await fetchJson(url);
    for (const v of json.results || []) {
      if (v.status && v.status !== 'OK') continue;
      const uses = v.uses || [];
      if (uses.length !== 2) continue;
      const names = uses.map((u) => u.card?.name).filter(Boolean);
      if (names.length !== 2) continue;
      const results = (v.produces || []).map((p) => p.feature?.name).filter(Boolean);
      const cmdr = uses.map((u) => (u.mustBeCommander ? 1 : 0));
      out.push([
        names[0],
        names[1],
        v.id,
        v.bracketTag || '',
        results.slice(0, 4).join('; '),
        (v.notablePrerequisites || '').replace(/\s+/g, ' ').trim().slice(0, 240),
        cmdr[0] || cmdr[1] ? cmdr : 0,
      ]);
    }
    url = json.next;
    pages++;
    if (pages > 400) throw new Error('Too many Commander Spellbook pages');
    await sleep(150);
  }
  if (out.length < 200) throw new Error(`Suspiciously few two-card combos: ${out.length}`);
  return out;
}

async function buildBracket() {
  const gcCards = await scryfallSearchAll('is:gamechanger');
  if (gcCards.length < 20) throw new Error(`Suspiciously few Game Changers: ${gcCards.length}`);
  const gameChangers = gcCards.map((c) => ({ n: c.name, c: c.game_changer_category || '' }));
  const names = async (q) => (await scryfallSearchAll(q)).map((c) => c.name);
  const mld = await names('otag:mass-land-denial game:paper');
  const extraTurns = await names('otag:extra-turn game:paper');
  const tutors = await names('otag:tutor game:paper');
  const combos = await spellbookTwoCardCombos();
  return {
    v: 1,
    updated: new Date().toISOString(),
    sources: {
      gameChangers: 'Scryfall is:gamechanger (official WotC list)',
      mld: 'Scryfall Tagger otag:mass-land-denial',
      extraTurns: 'Scryfall Tagger otag:extra-turn',
      tutors: 'Scryfall Tagger otag:tutor',
      combos: 'Commander Spellbook: 2-card combos producing an infinite or game-winning result',
    },
    gameChangers,
    mld,
    extraTurns,
    tutors,
    combos,
  };
}

/** A Scryfall bulk file (JSON Lines, gzip), streamed so the hundreds of MB of JSON never sit in memory. */
async function* scryfallBulkCards(info) {
  const url = info.jsonl_download_uri || info.download_uri;
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok || !res.body) throw new Error(`HTTP ${res.status} for ${url}`);
  let stream = Readable.fromWeb(res.body);
  // the file is served as application/gzip; only gunzip if fetch hasn't already decoded it
  if (/\.gz($|\?)/.test(url) && !/gzip/i.test(res.headers.get('content-encoding') || '')) stream = stream.pipe(createGunzip());
  const rl = readline.createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    const t = line.trim().replace(/,$/, '');
    if (!t || t === '[' || t === ']') continue;
    yield JSON.parse(t);
  }
}

/** Every printing, with only the fields the tables need: downloaded once, used for stores.json, treatments.json and scan.bin. */
let printings = null;
function loadPrintings() {
  printings ??= (async () => {
    const { json: info } = await fetchJson('https://api.scryfall.com/bulk-data/default-cards');
    const cards = [];
    /** one side's picture */
    const side = (o) => ({ illustration_id: o.illustration_id, image_uris: o.image_uris && { thumb: o.image_uris.thumb } });
    for await (const c of scryfallBulkCards(info)) {
      cards.push({
        id: c.id,
        name: c.name,
        set: c.set,
        set_type: c.set_type,
        collector_number: c.collector_number,
        released_at: c.released_at,
        layout: c.layout,
        lang: c.lang,
        rarity: c.rarity,
        frame: c.frame,
        border_color: c.border_color,
        frame_effects: c.frame_effects,
        full_art: c.full_art,
        oversized: c.oversized,
        variation: c.variation,
        games: c.games,
        image_status: c.image_status,
        ...side(c),
        card_faces: c.card_faces?.map(side),
        tcgplayer_id: c.tcgplayer_id,
        tcgplayer_etched_id: c.tcgplayer_etched_id,
        finishes: c.finishes,
        promo_types: c.promo_types,
        prices: { eur: c.prices?.eur, eur_foil: c.prices?.eur_foil },
      });
    }
    if (cards.length < 50000) throw new Error(`Suspiciously few Scryfall cards: ${cards.length}`);
    return { cards, updated: info.updated_at ?? null };
  })();
  return printings;
}

async function buildTreatmentFile() {
  const file = buildTreatments((await loadPrintings()).cards);
  const count = file.r.length / 2;
  if (count < 3000) throw new Error(`Suspiciously few special finishes: ${count}`);
  console.log(`  treatments: ${count} products; ${file.tags.join(' ')}`);
  return file;
}

async function buildThumbFile() {
  const { json: info } = await fetchJson('https://api.scryfall.com/bulk-data/oracle-cards');
  const cards = [];
  for await (const c of scryfallBulkCards(info)) cards.push({ id: c.id, name: c.name, layout: c.layout, set_type: c.set_type });
  if (cards.length < 30000) throw new Error(`Suspiciously few Scryfall card names: ${cards.length}`);
  return buildThumbs(cards);
}

async function fetchThumbFile(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  const file = await res.arrayBuffer();
  new ThumbDB(file); // throws if it isn't the table
  return file;
}

// ---- the scanner's table ----

const SCAN_FILES = ['scan.bin.gz', 'scan-refs.bin'];

async function fetchBytes(url) {
  const res = await fetch(url, { headers: { 'User-Agent': UA } });
  if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
  return new Uint8Array(await res.arrayBuffer());
}

/** Both files as they are live now. */
async function fetchScanFiles(url) {
  const [table, refs] = await Promise.all(SCAN_FILES.map((f) => fetchBytes(url.replace(/[^/]*$/, f))));
  readScanRefs(refs); // throws if it isn't the file
  return { table, refs, stats: null };
}

async function buildScan() {
  const [{ cards }, { json: sets }, netsFile] = await Promise.all([loadPrintings(), fetchJson('https://api.scryfall.com/sets'), readFile(new URL('../src/assets/scan-nets.bin', import.meta.url))]);
  let refs = null;
  try {
    if (FALLBACK) refs = readScanRefs(await fetchBytes(`${FALLBACK.replace(/\/$/, '')}/scan-refs.bin`));
  } catch (e) {
    console.log(`  no fingerprints from an earlier build (${e.message}): reading all pictures`);
  }
  const nets = netsFile.buffer.slice(netsFile.byteOffset, netsFile.byteOffset + netsFile.byteLength);
  const r = await buildScanTable({
    cards,
    sets: Object.fromEntries(sets.data.map((s) => [s.code, { icon: s.icon_svg_uri.replace(/^.*\/|\?.*$/g, '') }])),
    refs,
    nets: netsName(nets),
    compute: pictureService({ netsFile: nets, userAgent: UA }),
  });
  console.log(`  scan: ${JSON.stringify(r.stats)}`);
  if (r.stats.looks < 60000) throw new Error(`Suspiciously few card pictures: ${r.stats.looks} (${r.stats.failed} could not be read)`);
  return { ...r, table: gzipSync(r.table, { level: 9 }) };
}

async function buildStores() {
  const { cards, updated: bulkUpdated } = await loadPrintings();
  const { json: ck } = await fetchJson('https://api.cardkingdom.com/api/v2/pricelist', { timeoutMs: 180000 });
  const ckRows = ck.data || [];
  if (ckRows.length < 50000) throw new Error(`Suspiciously few Card Kingdom rows: ${ckRows.length}`);
  const { rows, ckCount, cmCount, unmatched } = buildStoreTable({ cards, ckRows });
  if (ckCount < 50000) throw new Error(`Only ${ckCount} Card Kingdom rows matched a TCGplayer product`);
  console.log(`  stores: ${rows.size} products; Card Kingdom ${ckCount} matched / ${unmatched} unmatched; Cardmarket ${cmCount}`);
  return {
    v: 1,
    updated: new Date().toISOString(),
    ck: { source: 'Card Kingdom public price list (api.cardkingdom.com)', asOf: ck.meta?.created_at ?? null, count: ckCount },
    cm: { source: 'Cardmarket trend prices via Scryfall bulk data', asOf: bulkUpdated, count: cmCount },
    ...encodeStoreTable(rows),
  };
}

/**
 * Exchange rates relative to USD. Prefers the Bank of Taiwan daily board (what Taiwan banks quote); it sometimes
 * answers automated clients with a bot-check page instead of the CSV — we don't try to get past that, we fall back
 * to ExchangeRate-API's free open endpoint (attribution shown in the app).
 */
async function buildFx() {
  const date = new Date().toISOString().slice(0, 10);
  try {
    const res = await fetch('https://rate.bot.com.tw/xrt/flcsv/0/day', { headers: { 'User-Agent': UA } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return { source: 'Bank of Taiwan', sourceUrl: 'https://rate.bot.com.tw/xrt?Lang=en-US', date, rates: parseBotRates(await res.text()) };
  } catch (e) {
    console.log(`  Bank of Taiwan rates unavailable (${e.message}); using ExchangeRate-API`);
  }
  const { json } = await fetchJson('https://open.er-api.com/v6/latest/USD');
  if (json.result !== 'success' || !(json.rates?.TWD > 0)) throw new Error('ExchangeRate-API returned no TWD rate');
  const pick = (c) => Math.round(json.rates[c] * 1e6) / 1e6;
  return {
    source: 'ExchangeRate-API',
    sourceUrl: 'https://www.exchangerate-api.com',
    date: json.time_last_update_unix ? new Date(json.time_last_update_unix * 1000).toISOString().slice(0, 10) : date,
    rates: { USD: 1, TWD: pick('TWD'), EUR: pick('EUR'), JPY: pick('JPY') },
  };
}

/**
 * Builds one file, or takes the copy that is live now when a source is down. `empty` is for a file the app can do
 * without: used when it isn't live yet either (the first deploy of a new file), instead of failing the whole build.
 */
async function withFallback(name, builder, { empty, read = async (url) => (await fetchJson(url)).json } = {}) {
  try {
    const t0 = Date.now();
    const data = await builder();
    console.log(`✓ ${name} built in ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    return { data, fresh: true };
  } catch (e) {
    console.error(`✗ ${name} failed: ${e.message}`);
    if (!FALLBACK) throw e;
    const url = `${FALLBACK.replace(/\/$/, '')}/${name}`;
    console.log(`  → using previously deployed ${url}`);
    try {
      return { data: await read(url), fresh: false };
    } catch (e2) {
      if (!empty) throw e2;
      console.error(`  ✗ no deployed copy (${e2.message}): shipping an empty ${name}`);
      return { data: empty, fresh: false };
    }
  }
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const fxBuilder = async () => {
    try {
      return { ...(await buildFx()), fresh: true };
    } catch (e) {
      console.error(`✗ exchange rates failed: ${e.message}`);
      if (!FALLBACK) throw e;
      const { json } = await fetchJson(`${FALLBACK.replace(/\/$/, '')}/meta.json`);
      if (!json.fx) throw e;
      return { ...json.fx, fresh: false };
    }
  };
  const [prices, bracket, stores, treatments, thumbs, scan, fx] = await Promise.all([
    withFallback('prices.json', buildPrices),
    withFallback('bracket.json', buildBracket),
    withFallback('stores.json', buildStores),
    withFallback('treatments.json', buildTreatmentFile, { empty: { v: 1, updated: new Date().toISOString(), tags: [], r: [] } }),
    withFallback('thumbs.bin', buildThumbFile, { empty: new ArrayBuffer(0), read: fetchThumbFile }),
    withFallback('scan.bin.gz', buildScan, { read: fetchScanFiles }),
    fxBuilder(),
  ]);
  await writeFile(path.join(OUT, 'prices.json'), JSON.stringify(prices.data));
  await writeFile(path.join(OUT, 'bracket.json'), JSON.stringify(bracket.data));
  await writeFile(path.join(OUT, 'stores.json'), JSON.stringify(stores.data));
  await writeFile(path.join(OUT, 'treatments.json'), JSON.stringify(treatments.data));
  await writeFile(path.join(OUT, 'thumbs.bin'), new Uint8Array(thumbs.data));
  await writeFile(path.join(OUT, SCAN_FILES[0]), scan.data.table);
  await writeFile(path.join(OUT, SCAN_FILES[1]), scan.data.refs);
  const meta = {
    v: 1,
    built: new Date().toISOString(),
    prices: { updated: prices.data.updated, asOf: prices.data.asOf, count: prices.data.count, fresh: prices.fresh },
    stores: {
      updated: stores.data.updated,
      fresh: stores.fresh,
      ck: { asOf: stores.data.ck.asOf, count: stores.data.ck.count },
      cm: { asOf: stores.data.cm.asOf, count: stores.data.cm.count },
    },
    fx,
    treatments: { updated: treatments.data.updated, fresh: treatments.fresh, count: treatments.data.r.length / 2 },
    thumbs: { fresh: thumbs.fresh, bytes: thumbs.data.byteLength },
    scan: { fresh: scan.fresh, bytes: scan.data.table.byteLength, ...scan.data.stats },
    bracket: {
      updated: bracket.data.updated,
      fresh: bracket.fresh,
      counts: {
        gameChangers: bracket.data.gameChangers.length,
        mld: bracket.data.mld.length,
        extraTurns: bracket.data.extraTurns.length,
        tutors: bracket.data.tutors.length,
        combos: bracket.data.combos.length,
      },
    },
  };
  await writeFile(path.join(OUT, 'meta.json'), JSON.stringify(meta, null, 2));
  console.log(JSON.stringify(meta, null, 2));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
