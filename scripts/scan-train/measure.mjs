#!/usr/bin/env node
/**
 * How well the scanner knows the cards in the made-up camera pictures of frames.py, from one picture each:
 *   node scripts/scan-train/measure.mjs <workDir> [dataDir]
 * dataDir holds the card table of a data build (scan.bin.gz); public/data if left out.
 *
 * It also fits what each clue for the version is worth (WEIGHTS in src/lib/vision/version.ts) to these pictures: on one
 * half of the cards, tried out on the other half, so it shows whether other weights would really be better.
 */
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { isMainThread, parentPort, Worker, workerData } from 'node:worker_threads';
import { gunzipSync } from 'node:zlib';
import sharp from 'sharp';
import { openEyes, readCard } from '../../src/lib/vision/read.ts';
import { foundIn } from '../../src/lib/vision/tracker.ts';
import { WEIGHTS } from '../../src/lib/vision/version.ts';

const id = (p) => `${p.set} ${p.cn}`;

if (isMainThread) {
  const [work, data = 'public/data'] = process.argv.slice(2);
  if (!work) throw new Error('usage: measure.mjs <workDir> [dataDir]');
  const pictures = JSON.parse(readFileSync(`${work}/frames/truth.json`, 'utf8'));
  const workers = Math.min(pictures.length, Math.max(1, Math.floor(availableParallelism() / 3)));
  const rows = [];
  await Promise.all(Array.from({ length: workers }, (_, k) => new Promise((resolve, reject) => {
    const w = new Worker(new URL(import.meta.url), { workerData: { work, data, pictures: pictures.filter((_, i) => i % workers === k) } });
    w.on('message', (row) => rows.push(row));
    w.on('error', reject);
    w.on('exit', resolve);
  })));
  const at = new Map(pictures.map((p, i) => [p.file, i]));
  report(rows.sort((a, b) => at.get(a.file) - at.get(b.file)));
} else {
  sharp.concurrency(1);
  const { work, data, pictures } = workerData;
  const file = (path) => Uint8Array.from(readFileSync(path)).buffer;
  const table = Uint8Array.from(gunzipSync(readFileSync(`${data}/scan.bin.gz`))).buffer;
  const eyes = openEyes(file(new URL('../../src/assets/scan-nets.bin', import.meta.url)), table);
  for (const p of pictures) {
    const { data: d, info } = await sharp(`${work}/frames/${p.file}`).removeAlpha().raw().toBuffer({ resolveWithObject: true });
    const start = performance.now();
    const found = foundIn(readCard(eyes, { w: info.width, h: info.height, ch: 3, d }));
    parentPort.postMessage({ ...p, ms: performance.now() - start, found: found && { name: found.name, certain: found.certain, versions: found.versions.map((v) => ({ id: id(v.printing), clues: v.clues })) } });
  }
}

function report(rows) {
  const percent = (part, all) => `${((100 * part.length) / Math.max(1, all.length)).toFixed(1)}%`.padStart(6);
  const named = (r) => r.found?.name === r.name;
  const exact = (r) => named(r) && r.found.versions[0]?.id === id(r);
  const line = (level, all) => {
    const certain = all.filter((r) => r.found?.certain);
    const ms = all.map((r) => r.ms).sort((a, b) => a - b)[all.length >> 1];
    console.log(`${level.padEnd(8)} ${all.length} pictures | right card ${percent(all.filter(named), all)}, wrong card ${percent(all.filter((r) => r.found && !named(r)), all)} | right version ${percent(all.filter(exact), all)} | version certain ${percent(certain, all)}, of these right ${percent(certain.filter(exact), certain)} | ${ms.toFixed(0)} ms a picture`);
  };
  for (const [level, all] of Map.groupBy(rows, (r) => r.level)) line(level, all);
  line('all', rows);

  // ---- what the clues are worth ----
  const known = rows.filter((r) => named(r) && r.found.versions.length > 1 && r.found.versions.some((v) => v.id === id(r)));
  const cards = [...new Set(known.map(id))];
  const half = (n) => known.filter((r) => cards.indexOf(id(r)) % 2 === n);
  const words = (w) => Object.entries(w).map(([k, v]) => `${k} ${Number(v.toPrecision(3))}`).join(', ');
  console.log(`\nweights now: ${words(WEIGHTS)}: ${judge(WEIGHTS, known)}`);
  for (const n of [0, 1]) console.log(`fitted on half ${n + 1}, tried on the other: ${judge(fitted(half(n)), half(1 - n))} (now ${judge(WEIGHTS, half(1 - n))})`);
  console.log(`fitted on all: ${words(fitted(known))}`);
}

/** how likely each version is with these weights */
function shares(w, r) {
  const scores = r.found.versions.map((v) => Object.keys(w).reduce((s, k) => s + w[k] * v.clues[k], 0));
  const top = Math.max(...scores);
  const e = scores.map((s) => Math.exp(s - top));
  const sum = e.reduce((a, b) => a + b, 0);
  return e.map((v) => v / sum);
}

function judge(w, rows) {
  let right = 0;
  let certain = 0;
  let certainRight = 0;
  for (const r of rows) {
    const s = shares(w, r);
    const best = s.indexOf(Math.max(...s));
    const hit = r.found.versions[best].id === id(r);
    right += hit;
    certain += s[best] >= 0.9;
    certainRight += hit && s[best] >= 0.9;
  }
  const percent = (n, of) => `${((100 * n) / Math.max(1, of)).toFixed(1)}%`;
  return `${percent(right, rows.length)} right, ${percent(certain, rows.length)} certain, ${percent(certainRight, certain)} of these right`;
}

/**
 * The weights that make the true versions likeliest, found by trying larger and smaller ones (there is only one best
 * point). `promo` and `scarce` stay: they say how rare such cards are in real piles, which made-up pictures can't tell.
 */
function fitted(rows) {
  const loss = (w) => {
    let sum = 0;
    for (const r of rows) sum -= Math.log(Math.max(1e-12, shares(w, r)[r.found.versions.findIndex((v) => v.id === id(r))]));
    // the weights now count a little, so clues that hardly matter in these pictures don't drift away
    return sum / rows.length + 0.001 * Object.keys(w).reduce((s, k) => s + (w[k] / WEIGHTS[k] - 1) ** 2, 0);
  };
  let best = { ...WEIGHTS };
  let least = loss(best);
  for (let factor = 1.4; factor > 1.01; factor = Math.sqrt(factor)) {
    for (let better = true; better; ) {
      better = false;
      for (const k of ['picture', 'number', 'code', 'symbol', 'stamp']) {
        for (const f of [factor, 1 / factor]) {
          const w = { ...best, [k]: best[k] * f };
          const l = loss(w);
          if (l < least - 1e-7) [best, least, better] = [w, l, true];
        }
      }
    }
  }
  return best;
}
