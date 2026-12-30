/**
 * Scan tab end-to-end check on an emulated iPhone 17 Pro, with Chromium's fake camera playing a real card:
 *   node e2e/scan.mjs <baseUrl> <workDir>
 * Needs ffmpeg and ImageMagick (to make the camera video). No account needed (signed-in checks are in full.mjs).
 * Takes about 3 minutes: one check waits out the 60 s the camera stays on under a card page.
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

  // ---- 2. a camera video: Sol Ring (C21 #263) inside the outline for 8 s, then an empty table for 3 s (looped) ----
  const sol = await cardImage('c21/263', `${out}/sol-ring.jpg`);
  const kraul = await cardImage('mkm/213', `${out}/kraul.jpg`);
  const ring = await cardImage('ltr/791', `${out}/ring.jpg`); // the surge foil version of #690: same picture, other number
  const bolt = await cardImage('4ed/208', `${out}/bolt.jpg`); // no set symbol, no number: looks like the older printings
  const src = { w: 720, h: 1280 };
  const r = viewToSource(guideRect(view), view, src);
  const geom = `${Math.round(r.w)}x${Math.round(r.h)}+${Math.round(r.x)}+${Math.round(r.y)}`;
  execFileSync('convert', ['-size', `${src.w}x${src.h}`, 'xc:#3b332c', '(', `${out}/sol-ring.jpg`, '-resize', `${Math.round(r.w)}x${Math.round(r.h)}!`, ')', '-geometry', geom, '-composite', `${out}/frame-card.png`]);
  execFileSync('convert', ['-size', `${src.w}x${src.h}`, 'xc:#3b332c', `${out}/frame-empty.png`]);
  // camera noise, new in every frame as in a real camera: one still noisy picture in a loop could stay unreadable forever
  execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-loop', '1', '-t', '8', '-i', `${out}/frame-card.png`, '-loop', '1', '-t', '3', '-i', `${out}/frame-empty.png`, '-filter_complex', '[0:v][1:v]concat=n=2:v=1,fps=5,noise=alls=9:allf=t,format=yuv420p', `${out}/camera.y4m`]);
  // phone photos of cards on a table: turned 2°, soft, JPEG; one card is small in its photo, one photo lies on its side
  const photo = (name, around, ...more) => execFileSync('convert', [`${out}/${name}.jpg`, '-background', '#4a4038', '-rotate', '2', '-gravity', 'center', '-extent', around, ...more, '-blur', '0x0.6', '-quality', '80', `${out}/${name}-photo.jpg`]);
  photo('kraul', '190%x170%');
  photo('ring', '135%x120%', '-rotate', '90');
  photo('bolt', '135%x120%');
  // the art and the rules text covered (glare, a finger): only the title and the small print are left
  execFileSync('convert', [`${out}/kraul.jpg`, '-fill', '#f2f0ea', '-draw', 'rectangle 30,105 642,820', `${out}/covered.jpg`]);
  photo('covered', '135%x120%');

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
  const reader = [];
  page.on('request', (q) => {
    if (/jsdelivr|unpkg|projectnaptha/.test(q.url())) cdn.push(q.url());
    if (/\/ocr\//.test(q.url())) reader.push(q.url());
  });
  page.on('dialog', (d) => d.accept());
  await page.goto(`${base}#/scan`);

  const hash = () => page.evaluate(() => location.hash);
  const onScan = () => page.waitForFunction(() => location.hash === '#/scan', null, { timeout: 10000 });
  const cardOpen = (id, timeout) => page.waitForFunction((cid) => location.hash.startsWith(`#/card/${cid}`), id, { timeout });
  const qtyOf = () => page.evaluate(() => Number(document.querySelector('[data-testid="scanned-row"]')?.getAttribute('data-qty') ?? 0));
  const camState = () => page.getAttribute('.scan-cam', 'data-camera');
  const statusText = () => page.evaluate(() => document.querySelector('[data-testid="scan-status"]')?.textContent ?? '');
  const tapBack = () => page.locator('.pane:not([hidden]) button[aria-label="Back"]').click();
  const tapTab = (name) => page.locator('nav.tabbar a', { hasText: name }).click();
  /** the camera states seen over a while (to show it never restarted) */
  const camStates = async (ms) => {
    const seen = new Set();
    for (const end = Date.now() + ms; Date.now() < end; ) {
      seen.add(await camState());
      await page.waitForTimeout(100);
    }
    return [...seen].join('/');
  };

  // ---- 3. camera + reader ----
  await page.getByRole('button', { name: 'Start camera' }).click();
  await page.waitForSelector('.scan-cam[data-camera="on"]', { timeout: 20000 });
  const t0 = Date.now();
  // all at once: a moment after the scanner is ready the first card is read, and its page covers the camera
  const live = await page.waitForFunction(() => {
    const el = document.querySelector('.scan-cam[data-scanner="ready"]');
    const switches = [...document.querySelectorAll('.scan-bar [role="switch"]')].map((x) => `${x.getAttribute('aria-label')}=${x.checked}`);
    return el && { w: el.clientWidth, h: el.clientHeight, guides: document.querySelectorAll('.scan-guide').length, switches: switches.join(', ') };
  }, null, { timeout: 90000 }).then((h) => h.jsonValue());
  ok(
    'camera starts with the card outline; the scanner loads from this site (no CDN)',
    live.guides === 1 && cdn.length === 0 && Math.abs(live.h - view.h) <= 2,
    `scanner ready in ${((Date.now() - t0) / 1000).toFixed(1)} s, camera box ${live.w}×${live.h}${cdn.length ? `; CDN: ${cdn[0]}` : ''}`,
  );
  ok('Auto and Open card switches are on by default', live.switches === 'Read automatically=true, Open each card after reading it=true', live.switches);

  // ---- 4. a card the camera reads opens its page, as from Search ----
  await cardOpen(sol.id, 90000);
  await page.waitForSelector('.pane:not([hidden]) .print.selected', { timeout: 20000 });
  const cp = await page.evaluate(() => {
    const p = document.querySelector('.pane:not([hidden])');
    return {
      hash: location.hash,
      title: p.querySelector('.card-title')?.textContent,
      badge: [...p.querySelectorAll('.card-head .badge')].map((b) => b.textContent).join(' | '),
      prices: /Prices & links/.test(p.textContent),
      pricesClosed: p.querySelector('.prices-head')?.getAttribute('aria-expanded') === 'false' && !p.querySelector('[data-testid="store-prices"]'),
      mainPrice: p.querySelector('[data-testid="prices-main"]')?.textContent ?? '',
      selected: p.querySelector('.print.selected .cn')?.textContent ?? '',
      note: !!p.querySelector('[data-testid="scan-note"]'),
      tab: document.querySelector('nav.tabbar a.active')?.textContent,
    };
  });
  const row0 = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="scanned-row"]');
    return el && { sid: el.dataset.sid, how: el.dataset.how, qty: Number(el.dataset.qty), text: el.textContent.replace(/\s+/g, ' ') };
  });
  ok(
    'a card the camera reads opens its page, as from Search: Sol Ring with C21 #263 picked under Versions, prices and links',
    cp.hash === `#/card/${sol.id}` && cp.title === 'Sol Ring' && /C21 · #263/.test(cp.badge) && cp.prices && cp.pricesClosed && /\$\d/.test(cp.mainPrice) && cp.selected === '#263' && !cp.note && cp.tab === 'Scan',
    `${cp.title} · ${cp.badge} · picked ${cp.selected} · Prices & links closed showing ${cp.mainPrice} · in the ${cp.tab} tab`,
  );
  ok('a clear picture needs no text reader: nothing of it was downloaded', reader.length === 0, reader[0]);
  ok('it is also on the Scanned list, once, with its exact printing and price', row0?.sid === sol.id && row0.how === 'printing' && row0.qty === 1 && /\$\d/.test(row0.text), row0?.text);
  await shot('card-page');
  const under = await camStates(2000);
  ok('under the card page the camera stays on and nothing more is read', under === 'on' && (await qtyOf()) === 1 && (await hash()) === `#/card/${sol.id}`, `camera ${under}, qty ${await qtyOf()}`);

  // ---- 5. Back: scanning goes on at once; the same card opens again only after it left the frame ----
  await tapBack();
  await onScan();
  const afterBack = await camStates(1200);
  ok('Back returns to the camera at once (no restart)', afterBack === 'on', `camera ${afterBack}`);
  await shot('camera');
  // the video's next pass: the card leaves the frame for 3 s and comes back
  await cardOpen(sol.id, 30000);
  const q2 = await qtyOf();
  ok('when the card leaves the frame and comes back, it opens again and counts as another copy', q2 === 2, `qty ${q2}`);
  // Back at once: this time the card is still in front of the camera for several seconds
  await tapBack();
  await onScan();
  let reopened = false;
  let left = false;
  for (const end = Date.now() + 3500; Date.now() < end; ) {
    if (/Hold a card/.test(await statusText())) left = true;
    if ((await hash()) !== '#/scan') {
      reopened = true;
      break;
    }
    await page.waitForTimeout(100);
  }
  ok('back on the camera with the same card still in front: not opened or counted again', !reopened && !left && (await qtyOf()) === 2, `reopened ${reopened}, card left the frame ${left}, status “${await statusText()}”, qty ${await qtyOf()}`);

  // ---- 6. a minute on a card page turns the camera off; Back turns it on again ----
  await page.getByRole('button', { name: 'View Sol Ring' }).click();
  await cardOpen(sol.id, 5000);
  const th = Date.now();
  await page.waitForSelector('.scan-cam[data-camera="off"]', { state: 'attached', timeout: 75000 });
  const heldFor = (Date.now() - th) / 1000;
  const released = await page.evaluate(() => document.querySelector('.scan-cam video').srcObject === null);
  await tapBack();
  await onScan();
  await page.waitForSelector('.scan-cam[data-camera="on"]', { timeout: 20000 });
  ok('after a minute on a card page the camera turns off; Back turns it on again', heldFor > 57 && heldFor < 68 && released, `off after ${heldFor.toFixed(0)} s, stream released ${released}`);

  // ---- 7. another tab turns the camera off at once, also from a card page, and it stays off under the card page ----
  await page.getByRole('button', { name: 'View Sol Ring' }).click();
  await cardOpen(sol.id, 5000);
  await tapTab('Search');
  await page.waitForSelector('.scan-cam[data-camera="off"]', { state: 'attached', timeout: 3000 });
  await tapTab('Scan');
  await cardOpen(sol.id, 5000); // the Scan tab still shows the card page (each tab keeps its place)
  const stillOff = await camStates(1500);
  await tapBack();
  await onScan();
  await page.waitForSelector('.scan-cam[data-camera="on"]', { timeout: 20000 });
  ok('another tab turns the camera off at once, even from a card page; it stays off under the card page until Back', stillOff === 'off' && (await page.locator('[data-testid="scanned-row"]').count()) === 1, `camera under the card page after coming back: ${stillOff}`);

  // ---- 8. nothing is read or opened while the Add all sheet is open ----
  const q8 = await qtyOf();
  await page.getByRole('button', { name: 'Add all…' }).click();
  await page.waitForSelector('.sheet', { timeout: 5000 });
  await page.waitForTimeout(12000); // more than one pass of the video
  const sheetStill = await page.locator('.sheet').count();
  const h8 = await hash();
  const q8b = await qtyOf();
  await page.locator('.sheet button[aria-label="Close"]').click();
  await page.getByRole('switch', { name: 'Open each card after reading it' }).click(); // off, for the next check
  ok('while the Add all sheet is open nothing is read or opened', sheetStill === 1 && h8 === '#/scan' && q8b === q8, `12 s: still on ${h8}, qty ${q8} → ${q8b}`);

  // ---- 9. Open card off: a card read only goes on the list ----
  await page.waitForFunction((q) => Number(document.querySelector('[data-testid="scanned-row"]')?.getAttribute('data-qty')) > q, q8b, { timeout: 30000 });
  // the outline is drawn where the card is (the video shows it exactly inside the dashed frame)
  const drawn = await page.waitForFunction(() => {
    const p = document.querySelector('[data-testid="scan-outline"]')?.getAttribute('points');
    const g = document.querySelector('.scan-guide');
    return p ? { p: p.split(' ').map(Number), g: [g.offsetLeft, g.offsetTop, g.offsetWidth, g.offsetHeight] } : null;
  }, null, { timeout: 10000 }).then((h) => h.jsonValue());
  const [gx, gy, gw, gh] = drawn.g;
  const off = Math.max(...[gx, gy, gx + gw, gy, gx + gw, gy + gh, gx, gy + gh].map((v, i) => Math.abs(v - drawn.p[i])));
  ok('the found card is outlined where it is', off < 0.03 * gw, `corners at most ${off.toFixed(1)} px off on a card ${gw} px wide`);
  await page.waitForTimeout(500);
  ok('with Open card off, a card read only goes on the Scanned list', (await hash()) === '#/scan' && (await qtyOf()) === q8b + 1, `qty ${q8b} → ${await qtyOf()}, still on ${await hash()}`);

  // ---- 10. photos: the exact version; and one to choose from when versions look alike ----
  // Open card back on (the switches hide with the camera); the card in front was just read, so nothing opens now
  await page.getByRole('switch', { name: 'Open each card after reading it' }).click();
  await page.getByRole('button', { name: 'Stop camera' }).click();
  await page.waitForSelector('.scan-cam[data-camera="off"]', { state: 'attached' });
  const hStop = await hash();
  const usePhoto = async (name) => {
    await page.setInputFiles('[data-testid="scan-photo"]', `${out}/${name}-photo.jpg`);
    await page.waitForFunction(() => location.hash.startsWith('#/card/'), null, { timeout: 60000 });
    await page.waitForSelector('.pane:not([hidden]) .print.selected', { timeout: 20000 });
    return page.evaluate(() => {
      const el = document.querySelector('[data-testid="scanned-row"]');
      return {
        hash: location.hash,
        title: document.querySelector('.pane:not([hidden]) .card-title')?.textContent,
        note: document.querySelector('.pane:not([hidden]) [data-testid="scan-note"]')?.textContent ?? '',
        picks: [...document.querySelectorAll('.pane:not([hidden]) [data-testid="scan-pick"]')].map((p) => p.textContent.trim()),
        sid: el.dataset.sid,
        how: el.dataset.how,
        text: el.textContent.replace(/\s+/g, ' '),
      };
    });
  };
  const kp = await usePhoto('kraul');
  ok('a photo of a card on a table (small, turned, soft) is read and its page opens, with the exact version', hStop === '#/scan' && kp.sid === kraul.id && kp.how === 'printing' && kp.hash === `#/card/${kraul.id}` && kp.title === 'Kraul Whipcracker' && !kp.note, kp.text);
  await tapBack();
  await onScan();
  const rp = await usePhoto('ring');
  ok('a photo on its side; two versions with the same picture are told apart by the small print, and the finish by its star', rp.sid === ring.id && rp.how === 'printing' && /Surge Foil/.test(rp.text), rp.text);
  await tapBack();
  await onScan();
  const bp = await usePhoto('bolt');
  ok('versions that look the same: the card page says so and offers the likely ones', bp.title === 'Lightning Bolt' && bp.how === 'partial' && /Tap yours/.test(bp.note) && bp.picks.length > 1 && bp.picks.includes('4ED #208'), bp.picks.join(', '));
  await shot('photo-choose');
  const other = bp.picks.find((p) => !bp.text.includes(p));
  await page.locator('.pane:not([hidden]) [data-testid="scan-pick"]', { hasText: other }).click();
  await page.waitForFunction((h) => location.hash !== h, bp.hash);
  const chosen = await page.evaluate(() => {
    const el = document.querySelector('[data-testid="scanned-row"]');
    return { hash: location.hash, note: document.querySelectorAll('.pane:not([hidden]) [data-testid="scan-note"]').length, how: el.dataset.how, id: `${el.dataset.set.toUpperCase()} #${el.dataset.cn}`, rows: document.querySelectorAll('[data-testid="scanned-row"]').length };
  });
  const unread = reader.length;
  ok('tapping one sets it on the Scanned list too', chosen.id === other && chosen.how === 'printing' && chosen.note === 0 && !chosen.hash.includes('?') && chosen.rows === 4, `${bp.text.trim()} → ${chosen.id}`);
  await tapBack();
  await onScan();
  const op = await usePhoto('covered');
  ok('a card whose picture is covered is known by the words: its title, and its version by the small print', unread === 0 && reader.length > 0 && cdn.length === 0 && op.sid === kraul.id && op.how === 'printing', `${op.text} (the text reader was started for it, from this site)`);
  await tapBack();
  await onScan();

  // ---- 11. reload: the Scan tab and its list come back ----
  await page.reload();
  await page.waitForSelector('[data-testid="scanned-row"]');
  ok('after an app reload the Scan tab and the Scanned list are still there', (await page.evaluate(() => location.hash)) === '#/scan' && (await page.locator('[data-testid="scanned-row"]').count()) === 4);

  // ---- 12. remove + undo ----
  await page.getByRole('button', { name: 'Remove Kraul Whipcracker' }).click();
  const afterRemove = await page.locator('[data-testid="scanned-row"]').count();
  await page.locator('.toast button', { hasText: 'Undo' }).click();
  await page.waitForFunction(() => document.querySelectorAll('[data-testid="scanned-row"]').length === 4);
  ok('remove a scanned card, then Undo', afterRemove === 3);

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
