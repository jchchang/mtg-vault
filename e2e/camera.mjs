/**
 * Camera permission check on an emulated iPhone 17 Pro (Chromium's fake camera plus iPhone's camera rules, below):
 *   node e2e/camera.mjs <baseUrl> <screenshotDir>
 * The phone may ask for the camera once while the app is open, however often Scan is left and opened again.
 * No account needed; about 30 seconds.
 */
import { mkdir } from 'node:fs/promises';
import { chromium, devices } from 'playwright';

const base = process.argv[2] || 'http://localhost:4173/mtg-vault/';
const out = process.argv[3] || '/tmp/mtg-e2e-camera';
await mkdir(out, { recursive: true });
const proxy = process.env.HTTPS_PROXY ? { server: process.env.HTTPS_PROXY, bypass: 'localhost,127.0.0.1' } : undefined;
const results = [];
let step = 0;
let page = null;
function ok(name, cond, detail = '') {
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${name}${detail ? `  — ${detail}` : ''}`);
  if (!cond) throw new Error(`Assertion failed: ${name} ${detail}`);
}
const shot = (name) => page.screenshot({ path: `${out}/${String(++step).padStart(2, '0')}-${name}.png` });

/**
 * iPhone's rules (WebKit source, December 2026; same model as src/lib/camera.test.ts): setCameraActive(false) turns the
 * camera off and mutes its track, setCameraActive(true) is refused outside a tap, and in the background the camera is off.
 * window.phone counts the camera requests: each one could show iPhone's question.
 */
function iphoneCamera() {
  const phone = { requests: 0, tracks: [], paused: false, hidden: false, tap: false, refused: 0 };
  window.phone = phone;
  const apply = () => {
    for (const t of phone.tracks) {
      const m = phone.paused || phone.hidden;
      if (t.readyState !== 'live' || t.isMuted === m) continue;
      t.isMuted = m;
      t.enabled = !m; // no picture while muted
      queueMicrotask(() => t.dispatchEvent(new Event(m ? 'mute' : 'unmute')));
    }
  };
  window.addEventListener('click', () => {
    phone.tap = true;
    setTimeout(() => (phone.tap = false), 0);
  }, true);
  const real = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices);
  navigator.mediaDevices.getUserMedia = async (c) => {
    phone.requests++;
    const s = await real(c);
    phone.paused = false;
    for (const t of s.getVideoTracks()) {
      t.isMuted = false;
      Object.defineProperty(t, 'muted', { get: () => t.isMuted });
      phone.tracks.push(t);
    }
    apply();
    return s;
  };
  navigator.mediaSession.setCameraActive = async (on) => {
    if (on && (phone.hidden || !phone.tap)) {
      phone.refused++;
      throw new DOMException('Activating capture must be called from a user gesture handler.', 'InvalidStateError');
    }
    phone.paused = !on;
    apply();
  };
  Object.defineProperty(document, 'visibilityState', { get: () => (phone.hidden ? 'hidden' : 'visible') });
  phone.background = (h) => {
    phone.hidden = h;
    apply();
    document.dispatchEvent(new Event('visibilitychange'));
  };
}

let exitCode = 0;
const browser = await chromium.launch({ proxy, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] });
try {
  const ctx = await browser.newContext({ ...devices['iPhone 17 Pro'], permissions: ['camera'] });
  await ctx.addInitScript(iphoneCamera);
  page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  page.on('dialog', (d) => d.accept());
  await page.goto(`${base}#/scan`);

  const state = () => page.getAttribute('.scan-cam', 'data-camera');
  const until = (s, timeout = 6000) => page.waitForSelector(`.scan-cam[data-camera="${s}"]`, { state: 'attached', timeout });
  const phone = () => page.evaluate(() => ({ requests: phone.requests, refused: phone.refused, running: phone.tracks.filter((t) => t.readyState === 'live' && !t.isMuted).length, live: phone.tracks.filter((t) => t.readyState === 'live').length }));
  const tapTab = (name) => page.locator('nav.tabbar a', { hasText: name }).click();
  const button = (name) => page.locator('.pane:not([hidden])').getByRole('button', { name, exact: true });
  /** the picture on the camera view is moving */
  const moving = () =>
    page.evaluate(async () => {
      const v = document.querySelector('.scan-cam video');
      const a = v.currentTime;
      await new Promise((r) => setTimeout(r, 700));
      return v.currentTime > a && v.videoWidth > 0;
    });
  const summary = async () => `camera ${await state()}, ${JSON.stringify(await phone())}`;

  // ---- first time: nothing starts by itself; one tap, one question ----
  await page.waitForTimeout(600);
  const first = await phone();
  ok('the first time, Scan explains itself and waits for Start camera', (await state()) === 'off' && first.requests === 0 && (await button('Start camera').isVisible()));
  await shot('first-open');
  await button('Start camera').click();
  await until('on', 15000);
  ok('Start camera turns it on', (await phone()).requests === 1 && (await moving()), await summary());

  // ---- away and back, several times ----
  for (const name of ['Search', 'Decks', 'Profile']) {
    await tapTab(name);
    await until('paused');
    const away = await phone();
    if (away.running) ok(`camera off while on ${name}`, false, await summary());
    await page.waitForTimeout(400);
    await tapTab('Scan');
    await until('on');
  }
  ok('leaving Scan turns the camera off, tapping Scan turns it on again, and the phone is not asked again', (await phone()).requests === 1 && (await phone()).refused === 0 && (await moving()), await summary());

  // ---- background ----
  await page.evaluate(() => phone.background(true));
  await page.waitForTimeout(1500);
  const bg = await phone();
  await page.evaluate(() => phone.background(false));
  await until('on');
  ok('after the app was in the background the camera comes back by itself, without asking', bg.running === 0 && bg.live === 1 && (await phone()).requests === 1 && (await moving()), await summary());

  // ---- a card page: Back is a tap, a swipe is not ----
  await page.evaluate(() => (location.hash = '#/card/4cbc6901-6a4a-4d0a-83ea-7eefa3b35021')); // Sol Ring C21 #263
  await page.waitForSelector('.pane:not([hidden]) .card-title', { timeout: 20000 });
  ok('under a card page the camera stays on for a minute', (await state()) === 'on', await summary());
  await tapTab('Search');
  await until('paused');
  await tapTab('Scan');
  await page.waitForSelector('.pane:not([hidden]) .card-title');
  await page.waitForTimeout(500);
  const covered = await phone();
  await page.locator('.pane:not([hidden]) button[aria-label="Back"]').click();
  await until('on');
  ok('it stays off under the card page after another tab; the Back button turns it on, without asking', covered.running === 0 && (await phone()).requests === 1 && (await moving()), await summary());

  await page.evaluate(() => (location.hash = '#/card/4cbc6901-6a4a-4d0a-83ea-7eefa3b35021'));
  await page.waitForSelector('.pane:not([hidden]) .card-title');
  await tapTab('Search');
  await until('paused');
  await page.evaluate(() => history.back()); // the phone's back swipe: to the card page…
  await page.waitForFunction(() => location.hash.startsWith('#/card/'));
  await page.evaluate(() => history.back()); // …and to the camera view
  await page.waitForFunction(() => location.hash === '#/scan');
  await button('Resume camera').waitFor({ timeout: 6000 });
  const swiped = await phone();
  await shot('resume');
  await button('Resume camera').click();
  await until('on');
  ok('after a back swipe (not a tap) it offers Resume camera instead of asking; one tap turns it on', swiped.refused === 1 && swiped.requests === 1 && (await phone()).requests === 1 && (await moving()), await summary());

  // ---- settings ----
  await button('Camera settings').click();
  await page.waitForSelector('.sheet [data-testid="camera-settings"]');
  const toggles = await page.evaluate(() => [...document.querySelectorAll('.sheet [role="switch"]')].map((x) => `${x.getAttribute('aria-label')}: ${x.checked}`));
  const access = await page.locator('.sheet [data-testid="camera-access"]').innerText();
  await page.locator('.sheet summary').click();
  const guide = await page.locator('.sheet details').innerText();
  await shot('settings');
  ok('Camera settings: starts with Scan (since the first Start camera), kept ready, access and the iPhone guide', toggles.join('|') === 'Start the camera when I open Scan: true|Keep the camera ready while the app is open: true' && /Allowed/.test(access) && /Website Settings/.test(guide), toggles.join(', '));

  await page.locator('.sheet').getByRole('switch', { name: 'Keep the camera ready while the app is open' }).click();
  await page.locator('.sheet button[aria-label="Close"]').click();
  await tapTab('Search');
  await until('off');
  const given = await phone();
  await tapTab('Scan');
  await until('on');
  ok('with "Keep the camera ready" off, leaving Scan gives the camera back (and coming back requests it anew)', given.live === 0 && (await phone()).requests === 2, await summary());

  await tapTab('Profile');
  const panel = page.locator('.pane:not([hidden]) [data-testid="camera-settings"]');
  await panel.scrollIntoViewIfNeeded();
  await panel.getByRole('switch', { name: 'Keep the camera ready while the app is open' }).click();
  await panel.getByRole('switch', { name: 'Start the camera when I open Scan' }).click();
  await shot('profile');
  await tapTab('Scan');
  await page.waitForTimeout(800);
  const manual = await phone();
  ok('the same settings in Profile: with "Start the camera when I open Scan" off, Scan waits for a tap', manual.requests === 2 && (await button('Start camera').isVisible()), await summary());
  await button('Start camera').click();
  await until('on');
  await tapTab('Search');
  await until('paused');
  await tapTab('Scan');
  await button('Resume camera').click();
  await until('on');
  ok('…and the camera is still kept: Resume camera does not ask', (await phone()).requests === 3, await summary());

  // ---- stop, and the next launch ----
  await button('Stop camera').click();
  await until('paused');
  const stopped = await phone();
  await page.evaluate(() => (location.hash = '#/card/4cbc6901-6a4a-4d0a-83ea-7eefa3b35021'));
  await page.waitForSelector('.pane:not([hidden]) .card-title');
  await page.locator('.pane:not([hidden]) button[aria-label="Back"]').click();
  await page.waitForFunction(() => location.hash === '#/scan');
  await page.waitForTimeout(500);
  const stays = await state();
  await button('Resume camera').click();
  await until('on');
  ok('Stop camera turns it off (also after looking at a card), and starting it again does not ask', stopped.running === 0 && stays === 'paused' && (await phone()).requests === 3, await summary());
  await button('Camera settings').click();
  await page.locator('.sheet').getByRole('switch', { name: 'Start the camera when I open Scan' }).click();
  await page.locator('.sheet button[aria-label="Close"]').click();
  await page.reload();
  await until('on', 15000);
  ok('the settings are remembered: opened again, the camera starts by itself', (await phone()).requests === 1, await summary());

  // ---- a camera that is on without a picture ----
  await page.evaluate(() => {
    const v = document.querySelector('.scan-cam video');
    v.pause();
    v.play = async () => undefined;
    phone.tracks.at(-1).enabled = false;
  });
  await tapTab('Search');
  await until('paused');
  await tapTab('Scan');
  await until('on');
  await page.waitForFunction(() => phone.requests === 2, null, { timeout: 8000 }).catch(() => undefined);
  ok('a camera that says it is on but shows no picture is started anew', (await phone()).requests === 2, await summary());

  // ---- "Don't Allow": only Start camera asks again ----
  const no = await ctx.newPage();
  await no.addInitScript(() => {
    localStorage.setItem('mtgvault:camera', '{"auto":true,"keep":true}');
    window.asked = 0;
    navigator.mediaDevices.getUserMedia = async () => {
      window.asked++;
      throw new DOMException('Permission denied', 'NotAllowedError');
    };
  });
  await no.goto(`${base}#/scan`);
  await no.waitForSelector('.scan-cam[data-camera="denied"]', { timeout: 10000 });
  for (const name of ['Search', 'Scan']) await no.locator('nav.tabbar a', { hasText: name }).click();
  await no.waitForTimeout(600);
  const askedByTabs = await no.evaluate(() => window.asked);
  const help = (await no.locator('.scan-off p').innerText()).replace(/\s+/g, ' ');
  await no.screenshot({ path: `${out}/${String(++step).padStart(2, '0')}-not-allowed.png` });
  await no.getByRole('button', { name: 'Start camera' }).click();
  await no.waitForTimeout(300);
  ok('after "Don\'t Allow", opening Scan again does not ask; Start camera does', askedByTabs === 1 && (await no.evaluate(() => window.asked)) === 2 && /Settings → Apps → Safari → Camera/.test(help), help);
  await no.close();

  // ---- opened from the Home Screen, iPhone's own setting is the only thing that stops the question at each launch ----
  const home = await ctx.newPage();
  await home.addInitScript(() => Object.defineProperty(navigator, 'standalone', { value: true }));
  await home.goto(`${base}#/profile`);
  await home.locator('[data-testid="camera-settings"] summary').click();
  const homeGuide = await home.locator('[data-testid="camera-settings"] details').innerText();
  ok('as a Home Screen app the guide names the iPhone setting, and that it counts for every website', /Settings → Apps → Safari → Camera/.test(homeGuide) && /every website/.test(homeGuide), homeGuide.replace(/\s+/g, ' ').slice(0, 120));
  await home.locator('[data-testid="camera-settings"]').screenshot({ path: `${out}/${String(++step).padStart(2, '0')}-home-screen-guide.png` });
  await home.close();

  ok('no uncaught errors', page.errors.length === 0, page.errors.slice(0, 3).join(' / '));
} catch (e) {
  exitCode = 1;
  console.error(e.message);
  if (page) await page.screenshot({ path: `${out}/zz-failure.png` }).catch(() => undefined);
} finally {
  await browser.close();
}
const passed = results.filter((r) => r.pass).length;
console.log(`\n${passed}/${results.length} checks passed`);
process.exit(exitCode || passed !== results.length ? 1 : 0);
