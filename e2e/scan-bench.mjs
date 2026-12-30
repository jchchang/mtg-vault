/**
 * Scan accuracy bench: runs the Scan tab's photo reader (the same OCR and matching code as the camera) on a fixed
 * sample of real cards from many sets and frames, and reports how often it finds the right card and the exact printing.
 *
 *   node e2e/scan-bench.mjs <baseUrl> <workDir> [--download] [--degrade] [--only=clean|camera]
 *
 * --download  fetch the sample images from Scryfall into <workDir>/clean (once)
 * --degrade   make camera-like copies in <workDir>/camera with ImageMagick: smaller, slightly turned, soft, darker,
 *             JPEG-compressed, on a table-coloured background
 * Clean Scryfall images are the best case; the camera-like set is closer to a phone photo but still not a real camera.
 */
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import { chromium, devices } from 'playwright';

const base = process.argv[2] || 'http://localhost:4173/mtg-vault/';
const work = process.argv[3] || '/tmp/mtg-scan-bench';
const flags = new Set(process.argv.slice(4));
const only = [...flags].find((f) => f.startsWith('--only='))?.slice(7);
const UA = { 'User-Agent': 'mtg-vault-scan-bench/1.0', Accept: 'application/json' };

// Two cards from each of these sets (positions 7 and 23 in collector-number order): 2014+ frames with the set line,
// older frames without it, Commander and Masters sets.
const SETS = ['m15', 'ktk', 'ori', 'bfz', 'kld', 'xln', 'dom', 'war', 'eld', 'thb', 'znr', 'khm', 'mid', 'snc', 'dmu', 'bro', 'one', 'mom', 'woe', 'lci', 'mkm', 'otj', 'blb', 'dsk', 'fdn', 'tdm', 'c21', 'cmm', '2xm', 'm14', 'm10', 'rav', '7ed', '4ed'];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function download() {
  await mkdir(`${work}/clean`, { recursive: true });
  const truth = {};
  for (const set of SETS) {
    const res = await fetch(`https://api.scryfall.com/cards/search?q=${encodeURIComponent(`set:${set} lang:en game:paper`)}&order=set&unique=prints`, { headers: UA });
    const j = await res.json();
    await sleep(120);
    for (const i of [7, 23]) {
      const c = j.data?.[i];
      if (!c) continue;
      const url = (c.image_uris ?? c.card_faces?.[0]?.image_uris)?.large;
      if (!url) continue;
      const file = `${c.set}_${c.collector_number.replace(/[^0-9a-z]/gi, '_')}.jpg`;
      const img = await fetch(url, { headers: { 'User-Agent': UA['User-Agent'] } });
      await writeFile(`${work}/clean/${file}`, Buffer.from(await img.arrayBuffer()));
      truth[file] = { name: c.name, set: c.set, cn: c.collector_number, frame: c.frame, released: c.released_at, border: c.border_color, full: !!c.full_art, effects: c.frame_effects ?? [] };
      await sleep(120);
    }
  }
  await writeFile(`${work}/truth.json`, JSON.stringify(truth, null, 1));
  console.log(`downloaded ${Object.keys(truth).length} cards`);
}

async function degrade() {
  await mkdir(`${work}/camera`, { recursive: true });
  const files = (await readdir(`${work}/clean`)).filter((f) => f.endsWith('.jpg'));
  files.forEach((f, k) => {
    const angle = ((k % 5) - 2) * 1.2; // -2.4° .. 2.4°
    execFileSync('convert', [
      `${work}/clean/${f}`,
      '-resize', '62%',
      '-background', '#4a4038', '-rotate', String(angle),
      '-gravity', 'center', '-extent', '130%x118%',
      '-blur', '0x0.7',
      '-modulate', '88,92',
      '-attenuate', '0.35', '+noise', 'Gaussian',
      '-quality', '72',
      `${work}/camera/${f}`,
    ]);
  });
  console.log(`made ${files.length} camera-like images`);
}

if (flags.has('--download') || !existsSync(`${work}/truth.json`)) await download();
if (flags.has('--degrade') || !existsSync(`${work}/camera`)) await degrade();
const truth = JSON.parse(await readFile(`${work}/truth.json`, 'utf8'));
const norm = (s) => s.toLowerCase().split(' // ')[0].normalize('NFD').replace(/[^a-z0-9]/g, '');

const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
const browser = await chromium.launch({ proxy });
const ctx = await browser.newContext({ ...devices['iPhone 17 Pro'] });
const page = await ctx.newPage();
// DEBUG_NET=1: every Scryfall API answer that isn't a 200, and every failed request
if (process.env.DEBUG_NET) {
  page.on('response', (r) => r.url().includes('api.scryfall.com') && r.status() !== 200 && console.log(`  net ${r.status()} ${r.url().slice(24, 140)}`));
  page.on('requestfailed', (q) => console.log(`  net FAILED ${q.failure()?.errorText} ${q.url().slice(0, 140)}`));
}
await page.goto(`${base}#/scan`);
await page.waitForSelector('[data-testid="scan-photo"]', { state: 'attached' });

const summary = {};
for (const variant of ['clean', 'camera']) {
  if (only && only !== variant) continue;
  const files = (await readdir(`${work}/${variant}`)).filter((f) => f.endsWith('.jpg')).sort();
  const rows = [];
  for (const f of files) {
    const t = truth[f];
    // empty the Scanned list (no reload: the OCR engine stays loaded, as in real use)
    if (await page.locator('[data-testid="scanned-row"]').count()) {
      await page.getByRole('button', { name: 'Clear', exact: true }).click();
      await page.waitForSelector('[data-testid="scanned-row"]', { state: 'detached' });
    }
    // a "couldn't read" message from the previous photo must be gone before this one counts
    await page.waitForSelector('.toast.error', { state: 'detached', timeout: 10000 }).catch(() => undefined);
    const t0 = Date.now();
    await page.setInputFiles('[data-testid="scan-photo"]', `${work}/${variant}/${f}`);
    const got = await Promise.race([
      page.waitForSelector('[data-testid="scanned-row"]', { timeout: 60000 }).then(async (el) => ({
        name: await el.evaluate((e) => e.querySelector('.bold')?.childNodes[0]?.textContent ?? ''),
        set: await el.getAttribute('data-set'),
        cn: await el.getAttribute('data-cn'),
        how: await el.getAttribute('data-how'),
      })),
      page.waitForSelector('.toast.error', { timeout: 60000 }).then(async (el) => ({ error: (await el.textContent())?.slice(0, 60) })),
    ]).catch((e) => ({ error: e.message.slice(0, 60) }));
    const ms = Date.now() - t0;
    const nameOk = !!got.name && norm(got.name) === norm(t.name);
    const printOk = nameOk && got.set === t.set && got.cn === t.cn;
    const setLine = t.released >= '2014-07-18';
    rows.push({ f, nameOk, printOk, setLine, ms });
    console.log(`${variant.padEnd(6)} ${nameOk ? (printOk ? 'PRINT' : 'NAME ') : 'MISS '} ${String(ms).padStart(5)}ms  ${t.set} #${t.cn} ${t.name}${got.error ? `  [${got.error}]` : nameOk ? (printOk ? '' : `  (got ${got.set} #${got.cn}, ${got.how})`) : `  (got ${got.name ?? '-'})`}`);
  }
  const pct = (a, b) => (b ? `${Math.round((100 * a) / b)}%` : '-');
  const recent = rows.filter((r) => r.setLine);
  summary[variant] = {
    cards: rows.length,
    name: pct(rows.filter((r) => r.nameOk).length, rows.length),
    printingOnCardsSince2014: pct(recent.filter((r) => r.printOk).length, recent.length),
    medianMs: rows.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(rows.length / 2)],
  };
}
console.log(JSON.stringify(summary, null, 1));
await browser.close();
