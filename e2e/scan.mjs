/**
 * Scan tab end-to-end check on an emulated iPhone 17 Pro, with Chromium's fake camera playing a real card:
 *   node e2e/scan.mjs <baseUrl> <workDir>
 * Needs ffmpeg and ImageMagick (to make the camera video). No account needed (signed-in checks are in full.mjs).
 */
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { chromium, devices } from 'playwright';

const base = process.argv[2] || 'http://localhost:4173/mtg-vault/';
const out = process.argv[3] || '/tmp/mtg-e2e-scan';
await mkdir(out, { recursive: true });
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
const device = devices['iPhone 17 Pro'];
const results = [];
let step = 0;
let page = null;

function ok(name, cond, detail = '') {
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!cond) throw new Error(`Assertion failed: ${name} ${detail}`);
}
const shot = (name) => page.screenshot({ path: `${out}/${String(++step).padStart(2, '0')}-${name}.png` });

// ---- the same outline maths as src/lib/scan.ts (guideRect + viewToSource) ----
function guideRect(view, margin = 0.05) {
  const ratio = 63 / 88;
  const w = Math.min(view.w * (1 - 2 * margin), view.h * (1 - 2 * margin) * ratio);
  const h = w / ratio;
  return { x: (view.w - w) / 2, y: (view.h - h) / 2, w, h };
}
function viewToSource(r, view, src) {
  const scale = Math.max(view.w / src.w, view.h / src.h);
  const ox = (view.w - src.w * scale) / 2;
  const oy = (view.h - src.h * scale) / 2;
  return { x: (r.x - ox) / scale, y: (r.y - oy) / scale, w: r.w / scale, h: r.h / scale };
}

async function fetchTo(url, file) {
  const res = await fetch(url, { headers: { 'User-Agent': 'mtg-vault-e2e/1.0', Accept: '*/*' } });
  if (!res.ok) throw new Error(`${url} → ${res.status}`);
  await writeFile(file, Buffer.from(await res.arrayBuffer()));
}
async function cardImage(setCn, file) {
  const res = await fetch(`https://api.scryfall.com/cards/${setCn}`, { headers: { 'User-Agent': 'mtg-vault-e2e/1.0', Accept: 'application/json' } });
  const c = await res.json();
  await fetchTo(c.image_uris.large, file);
  return c;
}

let exitCode = 0;
let browser = null;
try {
  // ---- 1. how big is the camera box on this phone? ----
  browser = await chromium.launch({ proxy });
  let ctx = await browser.newContext({ ...device });
  page = await ctx.newPage();
  await page.goto(`${base}#/scan`);
  await page.waitForSelector('.scan-cam');
  // the box while the camera runs: 3:4, at most 72% of the screen height (styles.css .scan-cam)
  const view = await page.evaluate(() => {
    const w = document.querySelector('.scan-cam').clientWidth;
    return { w, h: Math.min((w * 4) / 3, window.innerHeight * 0.72) };
  });
  const labels = await page.locator('nav.tabbar a').allTextContents();
  ok('Scan tab sits in the middle of the tab bar', JSON.stringify(labels) === JSON.stringify(['Collection', 'Decks', 'Scan', 'Search', 'Profile']), labels.join(' · '));
  await browser.close();

  // ---- 2. a camera video: Sol Ring (C21 #263) inside the outline for 4 s, then an empty table for 2 s (looped) ----
  const sol = await cardImage('c21/263', `${out}/sol-ring.jpg`);
  const kraul = await cardImage('mkm/213', `${out}/kraul.jpg`);
  const src = { w: 720, h: 1280 };
  const r = viewToSource(guideRect(view), view, src);
  const geom = `${Math.round(r.w)}x${Math.round(r.h)}+${Math.round(r.x)}+${Math.round(r.y)}`;
  execFileSync('convert', ['-size', `${src.w}x${src.h}`, 'xc:#3b332c', '(', `${out}/sol-ring.jpg`, '-resize', `${Math.round(r.w)}x${Math.round(r.h)}!`, ')', '-geometry', geom, '-composite', '-attenuate', '0.25', '+noise', 'Gaussian', `${out}/frame-card.png`]);
  execFileSync('convert', ['-size', `${src.w}x${src.h}`, 'xc:#3b332c', '-attenuate', '0.25', '+noise', 'Gaussian', `${out}/frame-empty.png`]);
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-t', '4', '-i', `${out}/frame-card.png`, '-loop', '1', '-t', '2', '-i', `${out}/frame-empty.png`, '-filter_complex', '[0:v][1:v]concat=n=2:v=1,fps=5,format=yuv420p', `${out}/camera.y4m`]);
  // a phone photo of a card on a table: smaller, turned 2°, soft, JPEG
  execFileSync('convert', [`${out}/kraul.jpg`, '-resize', '60%', '-background', '#4a4038', '-rotate', '2', '-gravity', 'center', '-extent', '135%x120%', '-blur', '0x0.6', '-quality', '75', `${out}/kraul-photo.jpg`]);

  browser = await chromium.launch({
    proxy,
    args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${out}/camera.y4m`],
  });
  ctx = await browser.newContext({ ...device, permissions: ['camera'] });
  page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  // (the OCR engine's image library logs things like "Error in pixScanForForeground: invalid box": not app errors)
  page.on('console', (m) => m.type() === 'error' && !/favicon|ERR_|Failed to load resource|^Error in (box|pix)\w*:|diacritics|Estimating resolution/.test(m.text()) && page.errors.push(m.text()));
  const cdn = [];
  page.on('request', (q) => /jsdelivr|unpkg|projectnaptha/.test(q.url()) && cdn.push(q.url()));
  page.on('dialog', (d) => d.accept());
  await page.goto(`${base}#/scan`);

  // ---- 3. camera + reader ----
  await page.getByRole('button', { name: 'Start camera' }).click();
  await page.waitForSelector('.scan-cam[data-camera="on"]', { timeout: 20000 });
  const t0 = Date.now();
  await page.waitForSelector('.scan-cam[data-ocr="ready"]', { timeout: 90000 });
  const liveView = await page.evaluate(() => {
    const el = document.querySelector('.scan-cam');
    return { w: el.clientWidth, h: el.clientHeight };
  });
  ok(
    'camera starts with the card outline; the reader loads from this site (no CDN)',
    (await page.locator('.scan-guide').count()) === 1 && cdn.length === 0 && Math.abs(liveView.h - view.h) <= 2,
    `reader ready in ${((Date.now() - t0) / 1000).toFixed(1)} s, camera box ${liveView.w}×${liveView.h}${cdn.length ? `; CDN: ${cdn[0]}` : ''}`,
  );
  await shot('camera');

  const row = page.locator('[data-testid="scanned-row"]').first();
  await row.waitFor({ timeout: 60000 });
  const first = { sid: await row.getAttribute('data-sid'), set: await row.getAttribute('data-set'), cn: await row.getAttribute('data-cn'), how: await row.getAttribute('data-how'), text: (await row.textContent()).replace(/\s+/g, ' ') };
  ok('auto scan reads Sol Ring with its exact printing (C21 #263) and shows the price', first.sid === sol.id && first.how === 'printing' && /Sol Ring/.test(first.text) && /\$\d/.test(first.text), first.text);
  const hitText = (await page.locator('[data-testid="scan-hit"]').textContent().catch(() => '')) ?? '';
  ok('the camera view confirms the card it read', /✓ Sol Ring/.test(hitText) && /C21 #263/.test(hitText), hitText);
  await shot('scanned');

  // the card is in view 4 s, gone 2 s, back again: one more copy per pass, not one per read
  await page.waitForFunction(() => Number(document.querySelector('[data-testid="scanned-row"]')?.getAttribute('data-qty')) >= 2, null, { timeout: 45000 });
  const tq = Date.now();
  await page.waitForTimeout(3000);
  const qty = Number(await row.getAttribute('data-qty'));
  const rows = await page.locator('[data-testid="scanned-row"]').count();
  ok('a card in view is added once; after it leaves and comes back it counts as another copy', qty >= 2 && qty <= 3 && rows === 1, `qty ${qty} after ${((Date.now() - tq) / 1000 + 0).toFixed(0)} s more, ${rows} row`);

  // ---- 4. leaving the tab turns the camera off; coming back turns it on ----
  await page.locator('nav.tabbar a', { hasText: 'Search' }).click();
  await page.waitForSelector('.scan-cam[data-camera="off"]', { state: 'attached', timeout: 5000 });
  const camOff = await page.evaluate(() => document.querySelector('.scan-cam video').srcObject === null);
  await page.locator('nav.tabbar a', { hasText: 'Scan' }).click();
  await page.waitForSelector('.scan-cam[data-camera="on"]', { timeout: 20000 });
  ok('switching tabs turns the camera off; back on Scan it restarts and the list is kept', camOff && (await page.locator('[data-testid="scanned-row"]').count()) === 1, `video stream released: ${camOff}`);

  // ---- 5. View opens the card page inside the Scan tab ----
  await page.getByRole('button', { name: 'View Sol Ring' }).click();
  await page.waitForFunction((id) => location.hash === `#/card/${id}`, sol.id);
  await page.waitForSelector('.pane:not([hidden]) h1');
  const camOnCard = await page.getAttribute('.scan-cam', 'data-camera');
  const activeTab = await page.locator('nav.tabbar a.active').textContent();
  await page.goBack();
  await page.waitForFunction(() => location.hash === '#/scan');
  await page.waitForSelector('.scan-cam[data-camera="on"]', { timeout: 20000 });
  ok('View opens the card page in the Scan tab (camera off meanwhile); Back returns to the camera and list', camOnCard === 'off' && activeTab === 'Scan', `camera ${camOnCard} on the card page, tab ${activeTab}`);

  // ---- 6. a photo ----
  await page.getByRole('button', { name: 'Stop camera' }).click();
  await page.waitForSelector('.scan-cam[data-camera="off"]', { state: 'attached' });
  await page.setInputFiles('[data-testid="scan-photo"]', `${out}/kraul-photo.jpg`);
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="scanned-row"]').length === 2, null, { timeout: 60000 });
  const top = page.locator('[data-testid="scanned-row"]').first();
  const kraulText = (await top.textContent()).replace(/\s+/g, ' ');
  ok('a photo of a card on a table (smaller, turned, soft) is read', (await top.getAttribute('data-sid')) === kraul.id, `${kraulText} (printing found by: ${await top.getAttribute('data-how')})`);
  await shot('photo');

  // ---- 7. reload: the Scan tab and its list come back ----
  await page.reload();
  await page.waitForSelector('[data-testid="scanned-row"]');
  ok('after an app reload the Scan tab and the Scanned list are still there', (await page.evaluate(() => location.hash)) === '#/scan' && (await page.locator('[data-testid="scanned-row"]').count()) === 2);

  // ---- 8. remove + undo ----
  await page.getByRole('button', { name: 'Remove Kraul Whipcracker' }).click();
  const afterRemove = await page.locator('[data-testid="scanned-row"]').count();
  await page.locator('.toast button', { hasText: 'Undo' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="scanned-row"]').length === 2);
  ok('remove a scanned card, then Undo', afterRemove === 1);

  ok('no uncaught errors', page.errors.length === 0, page.errors.slice(0, 3).join(' / '));
} catch (e) {
  exitCode = 1;
  console.error(e.message);
  if (page) await page.screenshot({ path: `${out}/zz-failure.png` }).catch(() => undefined);
} finally {
  await browser?.close();
}
const passed = results.filter((r) => r.pass).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(exitCode || passed !== results.length ? 1 : 0);
