#!/usr/bin/env node
/**
 * Fetches what the training needs into a work folder (about 2 GB):
 *   node scripts/scan-train/download.mjs <workDir> [--few]     --few: every 30th picture, to try the scripts out
 *
 *   thumbs    a small picture of every different card look (all but the test cards train the corner finder and fingerprint)
 *   detail    larger pictures of about 9,000 cards spread over all sets, plus stamped promos and cards of The List
 *   test      600 printings picked at random: only for measuring, never for training
 *   scenery   photos and card art that lie behind the cards
 *   *.json    what is printed on these cards, from Scryfall's bulk data
 *
 * Pictures of one kind go into one file (pack.bin) with an index (index.jsonl: [id, offset, length] a line). Started
 * again, it goes on where it stopped.
 */
import { appendFileSync, createReadStream, existsSync, mkdirSync, openSync, readFileSync, statSync, writeFileSync, writeSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import readline from 'node:readline';
import { createGunzip } from 'node:zlib';
import { scanLooks } from '../lib/scan-table.mjs';

const [work, few] = process.argv.slice(2);
if (!work) throw new Error('usage: download.mjs <workDir> [--few]');
mkdirSync(work, { recursive: true });
const UA = { 'User-Agent': 'scan-train/1.0', Accept: '*/*' };

/** the same "random" choice every time */
let state = 20261230;
const random = () => ((state = (Math.imul(state ^ (state >>> 15), 2246822519) + 0x6d2b79f5) | 0) >>> 0) / 4294967296;
function take(list, n) {
  const pool = [...list];
  const out = [];
  while (out.length < n && pool.length) out.push(pool.splice(Math.floor(random() * pool.length), 1)[0]);
  return out;
}

async function bulkCards() {
  const file = `${work}/cards.jsonl.gz`;
  if (!existsSync(file)) {
    const info = await (await fetch('https://api.scryfall.com/bulk-data/default-cards', { headers: UA })).json();
    const res = await fetch(info.jsonl_download_uri, { headers: UA });
    if (!res.ok) throw new Error(`HTTP ${res.status} for the bulk data`);
    await writeFile(file, res.body);
  }
  const cards = [];
  for await (const line of readline.createInterface({ input: createReadStream(file).pipe(createGunzip()) })) if (line.startsWith('{')) cards.push(JSON.parse(line.replace(/,$/, '')));
  return cards;
}

async function fetchAll(kind, wanted, atOnce = 40) {
  const pictures = wanted.filter((_, i) => !few || i % 30 === 0);
  const dir = `${work}/${kind}`;
  mkdirSync(dir, { recursive: true });
  const index = `${dir}/index.jsonl`;
  const have = new Set(existsSync(index) ? readFileSync(index, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)[0]) : []);
  const todo = pictures.filter((p) => !have.has(p.id));
  let at = existsSync(`${dir}/pack.bin`) ? statSync(`${dir}/pack.bin`).size : 0;
  const pack = openSync(`${dir}/pack.bin`, 'a');
  let next = 0;
  let failed = 0;
  const one = async ({ id, url }) => {
    for (let attempt = 0; attempt < 4; attempt++) {
      try {
        const res = await fetch(url, { headers: UA, signal: AbortSignal.timeout(30_000) });
        if (res.status === 404) break;
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const b = Buffer.from(await res.arrayBuffer());
        writeSync(pack, b);
        appendFileSync(index, `${JSON.stringify([id, at, b.length])}\n`);
        at += b.length;
        return;
      } catch {
        await new Promise((r) => setTimeout(r, 500 * 2 ** attempt));
      }
    }
    failed++;
  };
  await Promise.all(Array.from({ length: atOnce }, async () => { while (next < todo.length) await one(todo[next++]); }));
  console.log(`${kind}: ${pictures.length} pictures, ${todo.length - failed} new, ${failed} failed`);
}

/** what the Python scripts need to know of a card */
const facts = (c) => ({
  id: c.id, name: c.name, set: c.set, set_type: c.set_type, cn: c.collector_number, released: c.released_at, layout: c.layout, frame: c.frame, rarity: c.rarity,
  effects: c.frame_effects ?? [], full: !!c.full_art, finishes: c.finishes ?? [], promo: c.promo_types ?? [], type: c.type_line ?? '',
});
const face = (c) => c.image_uris ?? c.card_faces?.[0]?.image_uris;
const display = (c) => ({ id: c.id, url: face(c).thumb.replace('/thumb/', '/display/') });

const cards = await bulkCards();
const good = cards.filter((c) => c.lang === 'en' && c.games.includes('paper') && c.image_status === 'highres_scan' && face(c) && !['art_series', 'front_card', 'vanguard'].includes(c.layout));

// 600 printings for measuring: 440 at random, 160 more from before the set line (July 2014)
const ordinary = good.filter((c) => c.set_type !== 'memorabilia' && !['emblem', 'token', 'double_faced_token'].includes(c.layout));
const test = [...new Map([...take(ordinary, 440), ...take(ordinary.filter((c) => c.released_at < '2014-07-18'), 160)].map((c) => [c.id, c])).values()];
const tested = new Set(test.map((c) => c.id));
writeFileSync(`${work}/test.json`, JSON.stringify(test.map(facts)));

// up to 12 cards per set, as different as possible in rarity, border and finish
const bySet = Map.groupBy(good.filter((c) => !tested.has(c.id)), (c) => c.set);
const detail = new Map();
for (const list of bySet.values()) {
  const groups = [...Map.groupBy(take(list, list.length), (c) => [c.rarity, c.border_color, c.finishes.includes('nonfoil'), !!c.frame_effects?.includes('showcase')].join()).values()];
  let n = 0;
  for (let i = 0; i < 12 && n < 12; i++) for (const g of groups) if (g[i] && n < 12) (detail.set(g[i].id, g[i]), n++);
}
const stamped = good.filter((c) => !tested.has(c.id) && c.promo_types?.some((t) => t === 'stamped' || t === 'datestamped'));
for (const c of [...take(stamped, 1500), ...take(good.filter((c) => c.set === 'plst' && !tested.has(c.id)), 700)]) detail.set(c.id, c);
writeFileSync(`${work}/detail.json`, JSON.stringify([...detail.values()].map(facts)));

const sets = await (await fetch('https://api.scryfall.com/sets', { headers: UA })).json();
writeFileSync(`${work}/sets.json`, JSON.stringify(sets.data.map((s) => ({ code: s.code, released: s.released_at, icon: s.icon_svg_uri.replace(/^.*\/|\?.*$/g, '') }))));

const looks = scanLooks(cards);
/** looks of the test cards: the training leaves them out */
writeFileSync(`${work}/thumbs-test.json`, JSON.stringify(looks.flatMap((l, i) => (test.some((c) => c.name === l.name && l.cards.some((p) => p.set === c.set && p.cn === c.collector_number)) ? [i] : []))));
await fetchAll('thumbs', looks.map((l, i) => ({ id: String(i), url: l.thumb })));
await fetchAll('detail', [...detail.values()].map(display));
await fetchAll('test', test.map(display));
await fetchAll('scenery', [
  ...take(ordinary.filter((c) => c.border_color === 'borderless' || c.full_art), 60).map((c) => ({ id: c.id, url: face(c).thumb.replace('/thumb/', '/art/') })),
  ...Array.from({ length: 400 }, (_, i) => ({ id: `photo-${i}`, url: `https://picsum.photos/id/${i}/420/560` })),
], 8);
