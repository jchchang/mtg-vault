/**
 * Scan bench: how often, how exactly and how fast the Scan tab recognises cards. Real card images are shown to a
 * pretend camera one after the other (tilted, soft, dark, noisy, trembling), and the whole app does the rest.
 *
 *   node e2e/scan-bench.mjs <baseUrl> <workDir> [--every=N] [--level=good|typical|poor]
 *
 * --every=N  only every Nth card
 * --level    only this kind of picture (all three otherwise, at the same time)
 *
 * Two cards from each of 34 sets; their images come from Scryfall once and are kept in <workDir>. The pictures are
 * simulated: a real phone's camera is sharper, but has glare, shadows and a hand in the way.
 */
import { existsSync } from 'node:fs';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { chromium, devices } from 'playwright';

const base = process.argv[2] || 'http://localhost:4173/mtg-vault/';
const work = process.argv[3] || '/tmp/mtg-scan-bench';
const flags = Object.fromEntries(process.argv.slice(4).map((f) => f.replace(/^--/, '').split('=')));
const UA = { 'User-Agent': 'mtg-vault-scan-bench/1.0', Accept: 'application/json' };

// 2014+ frames with the set line, older frames without it, Commander and Masters sets
const SETS = ['m15', 'ktk', 'ori', 'bfz', 'kld', 'xln', 'dom', 'war', 'eld', 'thb', 'znr', 'khm', 'mid', 'snc', 'dmu', 'bro', 'one', 'mom', 'woe', 'lci', 'mkm', 'otj', 'blb', 'dsk', 'fdn', 'tdm', 'c21', 'cmm', '2xm', 'm14', 'm10', 'rav', '7ed', '4ed'];
/** how the pretend camera sees the cards: blur and tremble in pixels of a 1080 × 1920 picture, turn in degrees */
const LEVELS = {
  good: { blur: 0.8, light: 0.95, noise: 0.25, turn: 2, lean: 0.02, width: [780, 900], tremble: 2 },
  typical: { blur: 1.8, light: 0.75, noise: 0.45, turn: 5, lean: 0.05, width: [660, 860], tremble: 4 },
  poor: { blur: 2.8, light: 0.5, noise: 0.8, turn: 8, lean: 0.08, width: [560, 780], tremble: 7 },
};
/** longer than this and the card counts as not found */
const GIVE_UP_MS = 8000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function download() {
  await mkdir(work, { recursive: true });
  const cards = [];
  for (const set of SETS) {
    const res = await fetch(`https://api.scryfall.com/cards/search?q=${encodeURIComponent(`set:${set} lang:en game:paper`)}&order=set&unique=prints`, { headers: UA });
    const j = await res.json();
    await sleep(600); // searches: 2 per second at most
    for (const i of [7, 23]) {
      const c = j.data?.[i];
      const url = (c?.image_uris ?? c?.card_faces?.[0]?.image_uris)?.large;
      if (!url) continue;
      const file = `${c.set}_${c.collector_number.replace(/[^0-9a-z]/gi, '_')}.jpg`;
      const img = await fetch(url, { headers: { 'User-Agent': UA['User-Agent'] } });
      await writeFile(`${work}/${file}`, Buffer.from(await img.arrayBuffer()));
      cards.push({ file, name: c.name, set: c.set, cn: c.collector_number, line: c.frame === '2015' && c.released_at >= '2014-07-18' });
    }
  }
  await writeFile(`${work}/cards.json`, JSON.stringify(cards, null, 1));
  console.log(`downloaded ${cards.length} card images`);
}

/** Runs in the page before the app: getUserMedia gives a canvas that shows a card, or an empty table. */
function pretendCamera(level) {
  const [W, H] = [1080, 1920];
  const canvas = Object.assign(document.createElement('canvas'), { width: W, height: H });
  const g = canvas.getContext('2d', { alpha: false });
  const grain = Array.from({ length: 4 }, () => {
    const c = Object.assign(document.createElement('canvas'), { width: 512, height: 512 });
    const x = c.getContext('2d');
    const d = x.createImageData(512, 512);
    for (let i = 0; i < d.data.length; i += 4) {
      d.data[i] = d.data[i + 1] = d.data[i + 2] = 128 + (Math.random() + Math.random() + Math.random() - 1.5) * 110;
      d.data[i + 3] = 255;
    }
    x.putImageData(d, 0, 0);
    return c;
  });
  let scene = null; // the table with the card on it, before trembling and grain
  const draw = () => {
    const t = performance.now() / 1000;
    g.globalCompositeOperation = 'source-over';
    g.globalAlpha = 1;
    g.fillStyle = '#5a4c40';
    g.fillRect(0, 0, W, H);
    if (scene) g.drawImage(scene, Math.sin(t * 5.1) * level.tremble, Math.cos(t * 4.3) * level.tremble);
    g.globalCompositeOperation = 'soft-light';
    g.globalAlpha = level.noise;
    const n = grain[Math.floor(Math.random() * 4)];
    for (let y = -Math.random() * 500; y < H; y += 512) for (let x = -Math.random() * 500; x < W; x += 512) g.drawImage(n, x, y);
  };
  setInterval(draw, 40);
  draw();
  window.showCard = async (url, seed) => {
    if (!url) {
      scene = null;
      return draw();
    }
    const img = new Image();
    img.src = url;
    await img.decode();
    let s = seed * 7919 + 13;
    const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647) * 2 - 1; // −1..1, the same for a card in every run
    const c = Object.assign(document.createElement('canvas'), { width: W, height: H });
    const x = c.getContext('2d');
    x.fillStyle = `hsl(${180 + rnd() * 180}, ${12 + rnd() * 10}%, ${30 + rnd() * 22}%)`;
    x.fillRect(0, 0, W, H);
    const w = level.width[0] + ((rnd() + 1) / 2) * (level.width[1] - level.width[0]);
    const h = (w * 88) / 63;
    x.translate(W / 2 + rnd() * 50, H / 2 + rnd() * 60);
    x.rotate((rnd() * level.turn * Math.PI) / 180);
    x.filter = `blur(${level.blur}px) brightness(${level.light})`;
    // tilted away from the camera: row by row a little narrower
    const lean = rnd() * level.lean;
    const rows = 88;
    const strip = Object.assign(document.createElement('canvas'), { width: img.width, height: img.height });
    const y = strip.getContext('2d');
    for (let i = 0; i < rows; i++) {
      const k = 1 + lean * (i / rows - 0.5);
      y.drawImage(img, 0, (i * img.height) / rows, img.width, img.height / rows + 1, (img.width * (1 - k)) / 2, (i * img.height) / rows, img.width * k, img.height / rows + 1);
    }
    x.drawImage(strip, -w / 2, -h / 2, w, h);
    window.lastResult = result();
    window.namedAt = 0;
    scene = c;
    draw();
    window.shownAt = performance.now();
  };
  // when a new result appears on the screen (the one before may still be there)
  const result = () => document.querySelector('[data-testid="scan-hit"]')?.textContent ?? '';
  new MutationObserver(() => {
    if (!window.namedAt && window.shownAt && result() && result() !== window.lastResult) window.namedAt = performance.now();
  }).observe(document, { subtree: true, childList: true, characterData: true });
  navigator.mediaDevices.getUserMedia = async () => canvas.captureStream(25);
}

const norm = (s) => s.toLowerCase().split(' // ')[0].normalize('NFD').replace(/[^a-z0-9]/g, '');
const share = (rows, test) => (rows.length ? `${Math.round((100 * rows.filter(test).length) / rows.length)}%` : '–');
const at = (values, p) => values.sort((a, b) => a - b)[Math.min(values.length - 1, Math.floor(values.length * p))];

async function run(browser, name, cards) {
  const ctx = await browser.newContext({ ...devices['iPhone 17 Pro'] });
  const page = await ctx.newPage();
  await page.addInitScript(pretendCamera, LEVELS[name]);
  await page.route('**/bench-card/*', async (r) => r.fulfill({ body: await readFile(`${work}/${new URL(r.request().url()).pathname.split('/').pop()}`), contentType: 'image/jpeg' }));
  await page.goto(`${base}#/scan`);
  await page.getByRole('button', { name: 'Start camera' }).click();
  await page.waitForSelector('.scan-cam[data-scanner="ready"]', { timeout: 90000 });
  await page.getByRole('switch', { name: 'Open each card after reading it' }).click();
  const list = () => page.evaluate(() => [...document.querySelectorAll('[data-testid="scanned-row"]')].map((e) => ({ id: `${e.dataset.sid} ${e.dataset.qty}`, name: e.querySelector('.bold').childNodes[0].textContent, set: e.dataset.set, cn: e.dataset.cn, how: e.dataset.how })));
  const rows = [];
  for (const [i, card] of cards.entries()) {
    await page.evaluate(() => window.showCard(null));
    await page.waitForFunction(() => !document.querySelector('[data-testid="scan-outline"]')?.getAttribute('points'));
    await page.waitForTimeout(600); // the card counts as taken away
    const before = new Set((await list()).map((r) => r.id));
    await page.evaluate(([u, n]) => window.showCard(u, n), [`${base}bench-card/${card.file}`, i + 1]);
    let got = null;
    for (const end = Date.now() + GIVE_UP_MS; !got && Date.now() < end; await page.waitForTimeout(40)) got = (await list()).find((r) => !before.has(r.id)) ?? null;
    const ms = await page.evaluate(() => window.namedAt - window.shownAt);
    const named = !!got && norm(got.name) === norm(card.name);
    const exact = named && got.set === card.set && got.cn === card.cn;
    rows.push({ ...card, got, named, exact, ms: got ? ms : null });
    if (!exact) console.log(`  ${name}: ${card.name} ${card.set} #${card.cn} → ${got ? `${named ? '' : `${got.name} `}${got.set} #${got.cn}${got.how === 'printing' ? '' : ' (check the version)'}` : 'nothing'}`);
  }
  await ctx.close();
  const times = rows.filter((r) => r.ms != null).map((r) => r.ms);
  const sure = rows.filter((r) => r.got?.how === 'printing');
  return {
    pictures: name,
    cards: rows.length,
    'right card': share(rows, (r) => r.named),
    'wrong card': share(rows, (r) => r.got && !r.named),
    'exact version': share(rows, (r) => r.exact),
    '… since mid-2014': share(rows.filter((r) => r.line), (r) => r.exact),
    '… when certain': `${sure.filter((r) => r.exact).length} of ${sure.length}`,
    'result after': `${(at(times, 0.5) / 1000).toFixed(2)} s`,
    '… 9 of 10 within': `${(at(times, 0.9) / 1000).toFixed(2)} s`,
  };
}

if (!existsSync(`${work}/cards.json`)) await download();
const every = Number(flags.every ?? 1);
const cards = JSON.parse(await readFile(`${work}/cards.json`, 'utf8')).filter((_, i) => i % every === 0);
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
const browser = await chromium.launch({ proxy, args: ['--use-fake-ui-for-media-stream'] });
const levels = flags.level ? [flags.level] : Object.keys(LEVELS);
console.table(await Promise.all(levels.map((l) => run(browser, l, cards))));
await browser.close();
