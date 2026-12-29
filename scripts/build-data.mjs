#!/usr/bin/env node
/**
 * Builds the static data files the web app needs but cannot fetch from the browser
 * (the upstream APIs do not send CORS headers):
 *
 *   prices.json   TCGplayer Low / Mid / Market prices for every MTG product (via tcgcsv.com)
 *   bracket.json  Commander bracket inputs: Game Changers, mass land denial, extra turns,
 *                 tutors (Scryfall Tagger) and two-card combos (Commander Spellbook)
 *   meta.json     Timestamps + counts, polled by the app to know when to refresh
 *
 * Usage: node scripts/build-data.mjs --out public/data [--fallback-base https://host/app/data]
 *
 * If an upstream source fails, the previous deployed file is downloaded from
 * --fallback-base so a transient outage never ships an empty dataset.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

const args = Object.fromEntries(
  process.argv.slice(2).reduce((acc, cur, i, arr) => {
    if (cur.startsWith('--')) acc.push([cur.slice(2), arr[i + 1] && !arr[i + 1].startsWith('--') ? arr[i + 1] : 'true']);
    return acc;
  }, []),
);
const OUT = args.out || 'public/data';
const FALLBACK = args['fallback-base'] || '';
const UA = 'MTGVault-DataBuilder/1.0 (+https://github.com/jchchang/mtg-vault)';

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

async function withFallback(name, builder) {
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
    const { json } = await fetchJson(url);
    return { data: json, fresh: false };
  }
}

async function main() {
  await mkdir(OUT, { recursive: true });
  const [prices, bracket] = await Promise.all([
    withFallback('prices.json', buildPrices),
    withFallback('bracket.json', buildBracket),
  ]);
  await writeFile(path.join(OUT, 'prices.json'), JSON.stringify(prices.data));
  await writeFile(path.join(OUT, 'bracket.json'), JSON.stringify(bracket.data));
  const meta = {
    v: 1,
    built: new Date().toISOString(),
    prices: { updated: prices.data.updated, asOf: prices.data.asOf, count: prices.data.count, fresh: prices.fresh },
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
